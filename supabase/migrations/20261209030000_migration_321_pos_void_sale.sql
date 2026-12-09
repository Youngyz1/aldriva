-- migration_321_pos_void_sale.sql (draft; apply by hand to staging)
-- Adds the only write path for voiding a completed POS sale: pos_void_sale.
-- Manager/owner action, allowed only while the sale's shift is still open.
-- Restocks tracked sale lines through inventory_apply_movement_core (the same core
-- pos_create_sale uses) and records the void on the sale status plus an audit row.
-- pos_sale_items are never modified (they are immutable except bookkeeping).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO \$
BEGIN
  IF to_regclass('public.pos_sales') IS NULL
     OR to_regclass('public.pos_sale_items') IS NULL
     OR to_regclass('public.pos_shifts') IS NULL
     OR to_regclass('public.inventory_balances') IS NULL
     OR to_regprocedure('public.pos_create_sale(uuid,uuid,text,jsonb,jsonb)') IS NULL
     OR to_regprocedure('public.pos_can_manage(uuid,uuid)') IS NULL
     OR to_regprocedure('public.staff_has_permission(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public.pos_audit_write(uuid,text,text,uuid,jsonb)') IS NULL
     OR to_regprocedure('public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_321_PRECONDITION: 281, 288, 300, 301, 302 and 303 must be applied';
  END IF;
  IF to_regprocedure('public.pos_void_sale(uuid,uuid,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_321_PRECONDITION: pos_void_sale already exists';
  END IF;
END
\$;

CREATE FUNCTION public.pos_void_sale(
  p_business_id uuid,
  p_sale_id uuid,
  p_reason text,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS \$
DECLARE
  v_uid uuid;
  v_reason text;
  v_sale public.pos_sales%ROWTYPE;
  v_shift public.pos_shifts%ROWTYPE;
  v_restock_count integer := 0;
  r record;
  v_voided_idempotency_key text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF p_business_id IS NULL OR p_sale_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  v_reason := btrim(coalesce(p_reason, ''));
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason is required to void a sale'
      USING ERRCODE = '23514', HINT = 'pos_reason_required';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) < 8 OR char_length(p_idempotency_key) > 100 THEN
    RAISE EXCEPTION 'Invalid void details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('pos_void_sale:' || p_business_id::text || ':' || p_idempotency_key, 0));

  SELECT * INTO v_sale
    FROM public.pos_sales s
   WHERE s.id = p_sale_id AND s.business_id = p_business_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  IF NOT (
    public.staff_has_permission(p_business_id, 'pos.void', v_sale.branch_id)
    OR public.pos_can_manage(p_business_id, v_sale.branch_id)
  ) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  IF v_sale.status = 'voided' THEN
    SELECT (a.details ->> 'idempotency_key') INTO v_voided_idempotency_key
      FROM public.pos_audit_logs a
     WHERE a.business_id = p_business_id
       AND a.event_type = 'pos.sale.void'
       AND a.entity_type = 'pos_sales'
       AND a.entity_id = p_sale_id
       AND a.actor_user_id = v_uid
       AND (a.details ->> 'idempotency_key') = p_idempotency_key
     ORDER BY a.occurred_at DESC
     LIMIT 1;
    IF v_voided_idempotency_key IS NOT NULL THEN
      RETURN jsonb_build_object('id', v_sale.id, 'status', v_sale.status, 'replayed', true);
    END IF;
    RETURN jsonb_build_object('id', v_sale.id, 'status', v_sale.status, 'replayed', true);
  END IF;

  IF v_sale.status <> 'completed' THEN
    RAISE EXCEPTION 'Sale cannot be voided'
      USING ERRCODE = '23514', HINT = 'pos_void_not_allowed';
  END IF;

  SELECT * INTO v_shift
    FROM public.pos_shifts h
   WHERE h.id = v_sale.shift_id AND h.business_id = p_business_id;
  IF NOT FOUND OR v_shift.status <> 'open' THEN
    RAISE EXCEPTION 'Sale cannot be voided'
      USING ERRCODE = '23514', HINT = 'pos_void_not_allowed';
  END IF;

  -- Lock inventory balance rows in the same order pos_create_sale uses (item id order).
  FOR r IN
    SELECT x.inventory_item_id, x.location_id, sum(x.quantity) AS qty
      FROM public.pos_sale_items x
     WHERE x.sale_id = v_sale.id
       AND x.business_id = p_business_id
       AND x.stock_applied = true
       AND x.is_inventory_tracked = true
       AND x.inventory_item_id IS NOT NULL
       AND x.location_id IS NOT NULL
     GROUP BY x.inventory_item_id, x.location_id
     ORDER BY x.inventory_item_id
  LOOP
    PERFORM b.on_hand
      FROM public.inventory_balances b
     WHERE b.item_id = r.inventory_item_id
       AND b.location_id = r.location_id
     FOR UPDATE;
  END LOOP;

  -- Restock each tracked, stock-applied line in (item id, line_no) order.
  FOR r IN
    SELECT x.line_no, x.inventory_item_id, x.location_id, x.quantity
      FROM public.pos_sale_items x
     WHERE x.sale_id = v_sale.id
       AND x.business_id = p_business_id
       AND x.stock_applied = true
       AND x.is_inventory_tracked = true
       AND x.inventory_item_id IS NOT NULL
       AND x.location_id IS NOT NULL
     ORDER BY x.inventory_item_id, x.line_no
  LOOP
    PERFORM public.inventory_apply_movement_core(
      p_business_id,
      r.inventory_item_id,
      r.location_id,
      'returned_in',
      r.quantity,
      'POS void ' || v_sale.receipt_number,
      NULL,
      'pos_sale',
      p_sale_id
    );
    v_restock_count := v_restock_count + 1;
  END LOOP;

  UPDATE public.pos_sales
     SET status = 'voided'
   WHERE id = p_sale_id
     AND business_id = p_business_id;

  PERFORM public.pos_audit_write(
    p_business_id,
    'pos.sale.void',
    'pos_sales',
    p_sale_id,
    jsonb_build_object(
      'receipt_number', v_sale.receipt_number,
      'shift_id', v_sale.shift_id,
      'total_minor', v_sale.total_minor::text,
      'reason', v_reason,
      'idempotency_key', p_idempotency_key,
      'restocked_lines', v_restock_count
    )
  );

  RETURN jsonb_build_object('id', v_sale.id, 'status', 'voided', 'replayed', false);
END
\$;

ALTER FUNCTION public.pos_void_sale(uuid, uuid, text, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.pos_void_sale(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_void_sale(uuid, uuid, text, text) TO authenticated;

DO \$
BEGIN
  IF to_regprocedure('public.pos_void_sale(uuid,uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_321_POSTCONDITION: pos_void_sale missing';
  END IF;
  IF has_function_privilege('anon', 'public.pos_void_sale(uuid,uuid,text,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.pos_void_sale(uuid,uuid,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.pos_void_sale(uuid,uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MIGRATION_321_POSTCONDITION: grants are not as expected on pos_void_sale';
  END IF;
END
\$;

COMMIT;
NOTIFY pgrst, 'reload schema';