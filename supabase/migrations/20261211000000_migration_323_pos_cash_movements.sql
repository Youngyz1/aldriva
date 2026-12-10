-- migration_323_pos_cash_movements.sql (draft; apply by hand to staging)
-- Adds POS cash movements (pay in / pay out) as a blind-count ledger on open shifts.
-- Cash movements adjust the expected cash formula in pos_close_shift and
-- pos_refund_sale; they never expose expected cash and never limit pay outs.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
BEGIN
  IF to_regclass('public.pos_shifts') IS NULL
     OR to_regclass('public.pos_sales') IS NULL
     OR to_regclass('public.pos_sale_payments') IS NULL
     OR to_regclass('public.pos_refunds') IS NULL
     OR to_regprocedure('public.pos_close_shift(uuid,uuid,text,text,text)') IS NULL
     OR to_regprocedure('public.pos_refund_sale(uuid,uuid,uuid,uuid[],text,text,text)') IS NULL
     OR to_regprocedure('public.pos_can_manage(uuid,uuid)') IS NULL
     OR to_regprocedure('public.staff_has_permission(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public.pos_audit_write(uuid,text,text,uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_323_PRECONDITION: 281, 288, 300-303, 321, 322 must be applied';
  END IF;
  IF to_regclass('public.pos_cash_movements') IS NOT NULL
     OR to_regprocedure('public.pos_record_cash_movement(uuid,uuid,text,text,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_323_PRECONDITION: cash movement objects already exist';
  END IF;
  IF EXISTS (SELECT 1 FROM public.staff_permissions sp WHERE sp.key = 'pos.cash.movement') THEN
    RAISE EXCEPTION 'MIGRATION_323_PRECONDITION: pos.cash.movement permission already exists';
  END IF;
END
$pre$;

CREATE TABLE public.pos_cash_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id uuid,
  shift_id uuid NOT NULL,
  type text NOT NULL,
  amount_minor bigint NOT NULL,
  reason text NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id),
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_cash_movements_id_business_key UNIQUE (id, business_id),
  CONSTRAINT pos_cash_movements_idempotency_key UNIQUE (business_id, idempotency_key),
  CONSTRAINT pos_cash_movements_type_check CHECK (type IN ('pay_in', 'pay_out')),
  CONSTRAINT pos_cash_movements_amount_check CHECK (amount_minor > 0),
  CONSTRAINT pos_cash_movements_reason_check CHECK (char_length(reason) BETWEEN 3 AND 500),
  CONSTRAINT pos_cash_movements_key_check CHECK (char_length(idempotency_key) BETWEEN 8 AND 100),
  CONSTRAINT pos_cash_movements_shift_fk FOREIGN KEY (shift_id, business_id)
    REFERENCES public.pos_shifts (id, business_id),
  CONSTRAINT pos_cash_movements_branch_fk FOREIGN KEY (branch_id, business_id)
    REFERENCES public.business_branches (id, business_id)
);
CREATE INDEX pos_cash_movements_shift_idx ON public.pos_cash_movements (business_id, shift_id);

CREATE OR REPLACE FUNCTION public.pos_cash_movements_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $cash_movements_guard$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = OLD.business_id) THEN
      RAISE EXCEPTION 'pos_cash_movements rows cannot be deleted' USING ERRCODE = '42501', HINT = 'pos_sale_immutable';
    END IF;
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'pos_cash_movements rows cannot be updated' USING ERRCODE = '42501', HINT = 'pos_sale_immutable';
END
$cash_movements_guard$;

ALTER FUNCTION public.pos_cash_movements_guard() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_cash_movements_guard() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_pos_cash_movements_guard BEFORE UPDATE OR DELETE ON public.pos_cash_movements
  FOR EACH ROW EXECUTE FUNCTION public.pos_cash_movements_guard();

ALTER TABLE public.pos_cash_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_cash_movements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.pos_cash_movements TO authenticated;
GRANT SELECT ON public.pos_cash_movements TO service_role;

-- Managers of the branch see all movements; a cashier sees only movements on their own shifts.
CREATE POLICY pos_cash_movements_manager_select ON public.pos_cash_movements
  FOR SELECT TO authenticated
  USING (public.pos_can_manage(business_id, branch_id));

CREATE POLICY pos_cash_movements_cashier_select ON public.pos_cash_movements
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.pos_shifts s
     WHERE s.id = pos_cash_movements.shift_id
       AND s.business_id = pos_cash_movements.business_id
       AND s.cashier_user_id = auth.uid()
       AND coalesce(public.staff_has_permission(pos_cash_movements.business_id, 'pos.cash.movement', pos_cash_movements.branch_id), false)
  ));

-- Permission: pos.cash.movement (cash drawer pay in / pay out). Granted to cashier, manager, admin, owner.
INSERT INTO public.staff_permissions (key, description) VALUES
  ('pos.cash.movement', 'Record POS cash drawer movements (pay in / pay out)')
ON CONFLICT (key) DO NOTHING;

-- Built-in platform roles: owner/admin/manager (viewer: none), following 287 pattern.
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.staff_roles r
JOIN public.staff_permissions p ON p.key = 'pos.cash.movement'
WHERE r.role_scope = 'platform'
  AND r.is_active
  AND r.platform_role IN ('owner','admin','manager')
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Existing active per-business Cashier roles (created by pos_ensure_cashier_role, migration 305).
-- Future Cashier roles created by pos_ensure_cashier_role will need this key granted via role
-- management until that helper's key list is updated by a follow-up migration.
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.staff_roles r
JOIN public.staff_permissions p ON p.key = 'pos.cash.movement'
WHERE r.role_scope = 'business'
  AND r.is_active
  AND r.name = 'Cashier'
ON CONFLICT (role_id, permission_id) DO NOTHING;

CREATE FUNCTION public.pos_record_cash_movement(
  p_business_id uuid,
  p_shift_id uuid,
  p_type text,
  p_amount_minor text,
  p_reason text,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $record_cash_movement$
DECLARE
  v_uid uuid;
  v_shift public.pos_shifts%ROWTYPE;
  v_existing public.pos_cash_movements%ROWTYPE;
  v_reason text;
  v_amount bigint;
  v_movement_id uuid := gen_random_uuid();
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR p_business_id IS NULL OR p_shift_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  v_reason := btrim(coalesce(p_reason, ''));
  IF p_type IS NULL OR p_type NOT IN ('pay_in', 'pay_out') THEN
    RAISE EXCEPTION 'Invalid cash movement details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  IF p_amount_minor IS NULL OR btrim(p_amount_minor) !~ '^[0-9]{1,15}$' THEN
    RAISE EXCEPTION 'Invalid cash movement details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  v_amount := btrim(p_amount_minor)::bigint;
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Invalid cash movement details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason is required for a cash movement'
      USING ERRCODE = '23514', HINT = 'pos_reason_required';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) < 8 OR char_length(p_idempotency_key) > 100 THEN
    RAISE EXCEPTION 'Invalid cash movement details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('pos_record_cash_movement:' || p_business_id::text || ':' || p_idempotency_key, 0));

  SELECT * INTO v_shift
    FROM public.pos_shifts s
   WHERE s.id = p_shift_id AND s.business_id = p_business_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- Check permission before replay.
  IF NOT (
    (v_shift.cashier_user_id = v_uid
      AND coalesce(public.staff_has_permission(p_business_id, 'pos.cash.movement', v_shift.branch_id), false))
    OR coalesce(public.pos_can_manage(p_business_id, v_shift.branch_id), false)
  ) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  SELECT * INTO v_existing
    FROM public.pos_cash_movements m
   WHERE m.business_id = p_business_id AND m.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.shift_id = p_shift_id
       AND v_existing.type = p_type
       AND v_existing.amount_minor = v_amount
       AND v_existing.reason = v_reason
       AND v_existing.actor_user_id = v_uid THEN
      RETURN jsonb_build_object(
        'id', v_existing.id,
        'shift_id', v_existing.shift_id,
        'type', v_existing.type,
        'amount_minor', v_existing.amount_minor::text,
        'replayed', true
      );
    END IF;
    RAISE EXCEPTION 'Request key already used' USING ERRCODE = '23505', HINT = 'pos_key_conflict';
  END IF;

  IF v_shift.status <> 'open' THEN
    RAISE EXCEPTION 'Shift is not open' USING ERRCODE = '23514', HINT = 'pos_shift_not_open';
  END IF;

  INSERT INTO public.pos_cash_movements (
    id, business_id, branch_id, shift_id, type, amount_minor, reason, actor_user_id, idempotency_key
  ) VALUES (
    v_movement_id, p_business_id, v_shift.branch_id, p_shift_id, p_type, v_amount, v_reason, v_uid, p_idempotency_key
  );

  PERFORM public.pos_audit_write(
    p_business_id,
    'pos.cash.movement',
    'pos_cash_movements',
    v_movement_id,
    jsonb_build_object(
      'shift_id', p_shift_id,
      'type', p_type,
      'amount_minor', v_amount::text,
      'reason', v_reason,
      'idempotency_key', p_idempotency_key
    )
  );

  RETURN jsonb_build_object(
    'id', v_movement_id,
    'shift_id', p_shift_id,
    'type', p_type,
    'amount_minor', v_amount::text,
    'replayed', false
  );
END
$record_cash_movement$;

ALTER FUNCTION public.pos_record_cash_movement(uuid, uuid, text, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_record_cash_movement(uuid, uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_record_cash_movement(uuid, uuid, text, text, text, text) TO authenticated;


-- Update pos_ensure_cashier_role (305) so newly ensured Cashier roles also receive
-- pos.cash.movement. Only the key list/count change; everything else is identical to 305.
CREATE OR REPLACE FUNCTION public.pos_ensure_cashier_role(p_business_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_uid     uuid := auth.uid();
  v_keys    constant text[] := ARRAY['pos.view','pos.sell','pos.shift.open','pos.shift.close','pos.sales.view_own','pos.cash.movement'];
  v_role    uuid;
  v_active  boolean;
  v_created boolean := false;
  v_n       integer;
  v_added   text[];
  v_extra   text[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'A signed-in user is required'
      USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- Unknown business and missing rights give the same answer, so ids cannot be probed.
  IF NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id) THEN
    RAISE EXCEPTION 'Not allowed to set up POS roles for this business'
      USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- Same people who may create a business role through the table policies.
  -- Definer rights bypass those policies, so the rule is repeated here on purpose.
  IF NOT (
        EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id AND b.owner_id = v_uid)
     OR public.is_entity_member(public.staff_resolve_business_organizer(p_business_id), ARRAY['owner','admin','manager'])
     OR public.staff_has_permission(p_business_id, 'workforce.roles.manage', NULL)
     OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid AND p.role = 'admin' AND p.status = 'active')
  ) THEN
    RAISE EXCEPTION 'Not allowed to set up POS roles for this business'
      USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('pos_ensure_cashier_role:' || p_business_id::text, 0));

  SELECT count(*) INTO v_n FROM public.staff_permissions sp
   WHERE sp.key = ANY (v_keys) AND sp.is_active;
  IF v_n <> 6 THEN
    RAISE EXCEPTION 'The POS cashier permission keys are not all available'
      USING ERRCODE = 'P0001', HINT = 'pos_permission_missing';
  END IF;

  INSERT INTO public.staff_roles (business_id, name, description, role_scope, is_active)
  VALUES (p_business_id, 'Cashier',
          'Counter cashier: sell, open and close own shift, view own sales. Created by POS setup.',
          'business', true)
  ON CONFLICT (business_id, name) DO NOTHING
  RETURNING id INTO v_role;

  IF v_role IS NOT NULL THEN
    v_created := true;
    v_active := true;
  ELSE
    SELECT r.id, r.is_active INTO v_role, v_active
      FROM public.staff_roles r
     WHERE r.business_id = p_business_id AND r.name = 'Cashier';
  END IF;

  -- Each insert fires the escalation guard as the caller; a caller without a key is refused
  -- and the whole call (including a role created above) rolls back.
  WITH ins AS (
    INSERT INTO public.staff_role_permissions (role_id, permission_id)
    SELECT v_role, sp.id
      FROM public.staff_permissions sp
     WHERE sp.key = ANY (v_keys) AND sp.is_active
       AND NOT EXISTS (SELECT 1 FROM public.staff_role_permissions x
                        WHERE x.role_id = v_role AND x.permission_id = sp.id)
    ON CONFLICT (role_id, permission_id) DO NOTHING
    RETURNING permission_id
  )
  SELECT coalesce(array_agg(sp.key ORDER BY sp.key), ARRAY[]::text[]) INTO v_added
    FROM ins JOIN public.staff_permissions sp ON sp.id = ins.permission_id;

  SELECT coalesce(array_agg(sp.key ORDER BY sp.key), ARRAY[]::text[]) INTO v_extra
    FROM public.staff_role_permissions srp
    JOIN public.staff_permissions sp ON sp.id = srp.permission_id
   WHERE srp.role_id = v_role AND NOT (sp.key = ANY (v_keys));

  RETURN jsonb_build_object(
    'role_id', v_role::text,
    'created', v_created,
    'role_active', v_active,
    'keys_added', to_jsonb(v_added),
    'extra_keys', to_jsonb(v_extra)
  );
END
$fn$;

ALTER FUNCTION public.pos_ensure_cashier_role(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_ensure_cashier_role(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pos_ensure_cashier_role(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.pos_ensure_cashier_role(uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.pos_ensure_cashier_role(uuid) TO authenticated;
-- Replace pos_close_shift: only expected cash formula changes.
-- 3) Close a shift -----------------------------------------------------------
-- The cashier who owns the shift closes it (status 'closed', count required).
-- Someone holding pos.shift.manage can close another person's shift (status
-- 'force_closed', reason required, count optional) so a stuck shift never blocks a register.
-- Expected cash = opening float + captured cash payments of this shift's sales with status
-- completed, partially_refunded or refunded, minus cash refunds paid from this shift.
CREATE OR REPLACE FUNCTION public.pos_close_shift(
  p_business_id uuid,
  p_shift_id uuid,
  p_counted_cash_minor text,
  p_difference_reason text,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $close_shift$
DECLARE
  v_shift public.pos_shifts%ROWTYPE;
  v_existing public.pos_shifts%ROWTYPE;
  v_own boolean;
  v_status text;
  v_counted bigint;
  v_expected bigint;
  v_diff bigint;
  v_reason text;
  v_cash bigint;
  v_closed timestamptz;
BEGIN
  IF auth.uid() IS NULL OR p_business_id IS NULL OR p_shift_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 100
     OR (nullif(btrim(p_counted_cash_minor), '') IS NOT NULL
         AND btrim(p_counted_cash_minor) !~ '^[0-9]{1,15}$') THEN
    RAISE EXCEPTION 'Invalid close details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  v_counted := nullif(btrim(p_counted_cash_minor), '')::bigint;
  v_reason := nullif(btrim(coalesce(p_difference_reason, '')), '');
  IF v_reason IS NOT NULL AND char_length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Reason must be 3 to 500 characters' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('pos_close_shift:' || p_business_id::text || ':' || p_idempotency_key, 0));

  SELECT * INTO v_existing FROM public.pos_shifts s
   WHERE s.business_id = p_business_id AND s.close_idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.id = p_shift_id AND v_existing.closed_by = auth.uid() THEN
      RETURN jsonb_build_object(
        'id', v_existing.id, 'status', v_existing.status,
        'expected_cash_minor', v_existing.expected_cash_minor::text,
        'counted_cash_minor', v_existing.counted_cash_minor::text,
        'cash_difference_minor', v_existing.cash_difference_minor::text,
        'closed_at', v_existing.closed_at, 'replayed', true);
    END IF;
    RAISE EXCEPTION 'Request key already used' USING ERRCODE = '23505', HINT = 'pos_key_conflict';
  END IF;

  SELECT * INTO v_shift FROM public.pos_shifts s
   WHERE s.id = p_shift_id AND s.business_id = p_business_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  v_own := (v_shift.cashier_user_id = auth.uid());
  IF v_own THEN
    IF NOT public.staff_has_permission(p_business_id, 'pos.shift.close', v_shift.branch_id) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
    END IF;
  ELSIF NOT (public.pos_can_manage(p_business_id, v_shift.branch_id)
             OR public.staff_has_permission(p_business_id, 'pos.shift.manage', v_shift.branch_id)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  IF v_shift.status <> 'open' THEN
    RAISE EXCEPTION 'Shift is not open' USING ERRCODE = '23514', HINT = 'pos_shift_not_open';
  END IF;

  SELECT coalesce(sum(p.amount_minor), 0)::bigint INTO v_cash
    FROM public.pos_sale_payments p
    JOIN public.pos_sales sa ON sa.id = p.sale_id AND sa.business_id = p.business_id
   WHERE sa.shift_id = v_shift.id AND sa.business_id = p_business_id
     AND sa.status IN ('completed', 'partially_refunded', 'refunded')
     AND p.method = 'cash' AND p.status = 'captured';
  SELECT v_cash - coalesce(sum(r.amount_minor), 0)::bigint INTO v_cash
    FROM public.pos_refunds r
   WHERE r.shift_id = v_shift.id AND r.business_id = p_business_id
     AND r.method = 'cash';
  SELECT v_cash
       + coalesce(sum(CASE WHEN m.type = 'pay_in' THEN m.amount_minor ELSE 0 END), 0)::bigint
       - coalesce(sum(CASE WHEN m.type = 'pay_out' THEN m.amount_minor ELSE 0 END), 0)::bigint
    INTO v_cash
    FROM public.pos_cash_movements m
   WHERE m.shift_id = v_shift.id AND m.business_id = p_business_id;
  v_expected := v_shift.opening_float_minor + v_cash;

  IF v_own THEN
    v_status := 'closed';
    IF v_counted IS NULL THEN
      RAISE EXCEPTION 'The counted cash is required' USING ERRCODE = '23514', HINT = 'pos_count_required';
    END IF;
  ELSE
    v_status := 'force_closed';
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'A reason is required to close another cashier''s shift'
        USING ERRCODE = '23514', HINT = 'pos_reason_required';
    END IF;
  END IF;

  IF v_counted IS NOT NULL THEN
    v_diff := v_counted - v_expected;
    IF v_diff <> 0 AND v_reason IS NULL THEN
      RAISE EXCEPTION 'A reason is required when the count differs' USING ERRCODE = '23514', HINT = 'pos_reason_required';
    END IF;
  END IF;

  UPDATE public.pos_shifts
     SET status = v_status,
         expected_cash_minor = v_expected,
         counted_cash_minor = v_counted,
         cash_difference_minor = v_diff,
         difference_reason = v_reason,
         close_idempotency_key = p_idempotency_key,
         closed_at = now(),
         closed_by = auth.uid()
   WHERE id = v_shift.id
   RETURNING closed_at INTO v_closed;

  PERFORM public.pos_audit_write(
    p_business_id, 'pos.shift.close', 'pos_shifts', v_shift.id,
    jsonb_build_object('status', v_status,
                       'expected_cash_minor', v_expected::text,
                       'counted_cash_minor', v_counted::text,
                       'cash_difference_minor', v_diff::text,
                       'by_owner', v_own)
  );

  RETURN jsonb_build_object(
    'id', v_shift.id, 'status', v_status,
    'expected_cash_minor', v_expected::text,
    'counted_cash_minor', v_counted::text,
    'cash_difference_minor', v_diff::text,
    'closed_at', v_closed, 'replayed', false
  );
END
$close_shift$;

ALTER FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_close_shift(uuid, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_refund_sale(
  p_business_id uuid,
  p_sale_id uuid,
  p_shift_id uuid,
  p_line_ids uuid[],
  p_method text,
  p_reason text,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $refund_sale$
DECLARE
  v_uid uuid;
  v_reason text;
  v_sale public.pos_sales%ROWTYPE;
  v_shift public.pos_shifts%ROWTYPE;
  v_existing public.pos_refunds%ROWTYPE;
  v_refund_id uuid := gen_random_uuid();
  v_amount bigint := 0;
  v_captured bigint := 0;
  v_refunded bigint := 0;
  v_requested integer := 0;
  v_distinct integer := 0;
  v_line_total integer := 0;
  v_restock_count integer := 0;
  v_remaining integer := 0;
  v_new_status text;
  r record;
  v_existing_line_ids uuid[];
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR p_business_id IS NULL OR p_sale_id IS NULL OR p_shift_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  v_reason := btrim(coalesce(p_reason, ''));
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason is required to refund a sale'
      USING ERRCODE = '23514', HINT = 'pos_reason_required';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) < 8 OR char_length(p_idempotency_key) > 100 THEN
    RAISE EXCEPTION 'Invalid refund details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash','card_external','card_stripe','bank_transfer','mobile_money','crypto','other') THEN
    RAISE EXCEPTION 'Invalid refund details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  IF p_line_ids IS NULL OR coalesce(array_length(p_line_ids, 1), 0) < 1 THEN
    RAISE EXCEPTION 'Refund cannot be completed' USING ERRCODE = '23514', HINT = 'pos_refund_not_allowed';
  END IF;
  v_requested := array_length(p_line_ids, 1);
  SELECT count(DISTINCT x) INTO v_distinct FROM unnest(p_line_ids) AS x;
  IF v_distinct <> v_requested OR array_position(p_line_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Refund cannot be completed' USING ERRCODE = '23514', HINT = 'pos_refund_not_allowed';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('pos_refund_sale:' || p_business_id::text || ':' || p_idempotency_key, 0));

  SELECT * INTO v_sale
    FROM public.pos_sales s
   WHERE s.id = p_sale_id AND s.business_id = p_business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  IF NOT (
    coalesce(public.staff_has_permission(p_business_id, 'pos.refund', v_sale.branch_id), false)
    OR coalesce(public.pos_can_manage(p_business_id, v_sale.branch_id), false)
  ) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- Lock order: paying shift, then sale, then inventory balances.
  SELECT * INTO v_shift
    FROM public.pos_shifts h
   WHERE h.id = p_shift_id AND h.business_id = p_business_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  SELECT * INTO v_sale
    FROM public.pos_sales s
   WHERE s.id = p_sale_id AND s.business_id = p_business_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  SELECT * INTO v_existing
    FROM public.pos_refunds rf
   WHERE rf.business_id = p_business_id AND rf.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    SELECT array_agg(rl.sale_item_id ORDER BY rl.sale_item_id) INTO v_existing_line_ids
      FROM public.pos_refund_lines rl
     WHERE rl.refund_id = v_existing.id;
    IF v_existing.sale_id = p_sale_id
       AND v_existing.shift_id = p_shift_id
       AND v_existing.method = p_method
       AND v_existing.reason = v_reason
       AND v_existing.amount_minor = (
         SELECT coalesce(sum(i.line_total_minor), 0)::bigint
           FROM public.pos_sale_items i
          WHERE i.sale_id = p_sale_id AND i.business_id = p_business_id AND i.id = ANY(p_line_ids)
       )
       AND coalesce(v_existing_line_ids, ARRAY[]::uuid[]) = (
         SELECT array_agg(x ORDER BY x) FROM (SELECT DISTINCT unnest(p_line_ids) AS x) t
       ) THEN
      RETURN jsonb_build_object(
        'id', v_existing.id, 'sale_id', v_existing.sale_id, 'status', v_sale.status,
        'amount_minor', v_existing.amount_minor::text, 'replayed', true
      );
    END IF;
    RAISE EXCEPTION 'Request key already used' USING ERRCODE = '23505', HINT = 'pos_key_conflict';
  END IF;

  IF v_shift.status <> 'open' OR v_shift.branch_id IS DISTINCT FROM v_sale.branch_id THEN
    RAISE EXCEPTION 'Refund cannot be completed' USING ERRCODE = '23514', HINT = 'pos_refund_not_allowed';
  END IF;
  IF v_sale.status NOT IN ('completed', 'partially_refunded') THEN
    RAISE EXCEPTION 'Refund cannot be completed' USING ERRCODE = '23514', HINT = 'pos_refund_not_allowed';
  END IF;

  IF p_method = 'cash' THEN
    -- Drawer cash computed exactly as pos_close_shift does (float + cash sales - cash refunds + pay ins - pay outs).
    SELECT v_shift.opening_float_minor
         + coalesce(sum(p.amount_minor), 0)::bigint
         - (
           SELECT coalesce(sum(rf2.amount_minor), 0)::bigint
             FROM public.pos_refunds rf2
            WHERE rf2.shift_id = v_shift.id
              AND rf2.business_id = p_business_id
              AND rf2.method = 'cash'
         )
         + (
           SELECT coalesce(sum(CASE WHEN m.type = 'pay_in' THEN m.amount_minor ELSE 0 END), 0)::bigint
                - coalesce(sum(CASE WHEN m.type = 'pay_out' THEN m.amount_minor ELSE 0 END), 0)::bigint
             FROM public.pos_cash_movements m
            WHERE m.shift_id = v_shift.id
              AND m.business_id = p_business_id
         )
      INTO v_captured
      FROM public.pos_sale_payments p
      JOIN public.pos_sales sa ON sa.id = p.sale_id AND sa.business_id = p.business_id
     WHERE sa.shift_id = v_shift.id AND sa.business_id = p_business_id
       AND sa.status IN ('completed', 'partially_refunded', 'refunded')
       AND p.method = 'cash' AND p.status = 'captured';

    SELECT coalesce(sum(i.line_total_minor), 0)::bigint INTO v_amount
      FROM public.pos_sale_items i
     WHERE i.sale_id = p_sale_id AND i.business_id = p_business_id AND i.id = ANY(p_line_ids);
    IF v_amount > v_captured THEN
      RAISE EXCEPTION 'Not enough cash in drawer for this refund'
        USING ERRCODE = '23514', HINT = 'pos_refund_insufficient_cash';
    END IF;
  END IF;

  SELECT count(*) INTO v_line_total
    FROM public.pos_sale_items i
   WHERE i.sale_id = p_sale_id AND i.business_id = p_business_id AND i.id = ANY(p_line_ids);
  IF v_line_total <> v_requested THEN
    RAISE EXCEPTION 'Refund cannot be completed' USING ERRCODE = '23514', HINT = 'pos_refund_not_allowed';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.pos_refund_lines rl
     WHERE rl.sale_id = p_sale_id AND rl.business_id = p_business_id
       AND rl.sale_item_id = ANY(p_line_ids)
  ) THEN
    RAISE EXCEPTION 'Refund cannot be completed' USING ERRCODE = '23514', HINT = 'pos_refund_not_allowed';
  END IF;

  SELECT coalesce(sum(i.line_total_minor), 0)::bigint INTO v_amount
    FROM public.pos_sale_items i
   WHERE i.sale_id = p_sale_id AND i.business_id = p_business_id AND i.id = ANY(p_line_ids);
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Refund cannot be completed' USING ERRCODE = '23514', HINT = 'pos_refund_not_allowed';
  END IF;

  SELECT coalesce(sum(p.amount_minor), 0)::bigint INTO v_captured
    FROM public.pos_sale_payments p
   WHERE p.sale_id = p_sale_id AND p.business_id = p_business_id
     AND p.method = p_method AND p.status = 'captured';
  IF v_captured <= 0 THEN
    RAISE EXCEPTION 'Refund cannot be completed' USING ERRCODE = '23514', HINT = 'pos_refund_not_allowed';
  END IF;

  SELECT coalesce(sum(rf.amount_minor), 0)::bigint INTO v_refunded
    FROM public.pos_refunds rf
   WHERE rf.sale_id = p_sale_id AND rf.business_id = p_business_id
     AND rf.method = p_method;
  IF v_refunded + v_amount > v_captured THEN
    RAISE EXCEPTION 'Refund cannot be completed' USING ERRCODE = '23514', HINT = 'pos_refund_not_allowed';
  END IF;

  -- Lock inventory balance rows in item-id order for restockable selected lines.
  FOR r IN
    SELECT x.inventory_item_id, x.location_id, sum(x.quantity) AS qty
      FROM public.pos_sale_items x
     WHERE x.sale_id = p_sale_id
       AND x.business_id = p_business_id
       AND x.id = ANY(p_line_ids)
       AND x.stock_applied = true
       AND x.stock_anomaly_type IS NULL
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

  INSERT INTO public.pos_refunds (
    id, business_id, branch_id, sale_id, shift_id, method, amount_minor, reason, actor_user_id, idempotency_key
  ) VALUES (
    v_refund_id, p_business_id, v_sale.branch_id, p_sale_id, p_shift_id, p_method, v_amount, v_reason, v_uid, p_idempotency_key
  );

  FOR r IN
    SELECT x.id AS sale_item_id, x.line_no, x.line_total_minor, x.inventory_item_id, x.location_id, x.quantity,
           (x.stock_applied = true
            AND x.stock_anomaly_type IS NULL
            AND x.is_inventory_tracked = true
            AND x.inventory_item_id IS NOT NULL
            AND x.location_id IS NOT NULL) AS can_restock
      FROM public.pos_sale_items x
     WHERE x.sale_id = p_sale_id
       AND x.business_id = p_business_id
       AND x.id = ANY(p_line_ids)
     ORDER BY x.inventory_item_id, x.line_no
  LOOP
    IF r.can_restock THEN
      PERFORM public.inventory_apply_movement_core(
        p_business_id,
        r.inventory_item_id,
        r.location_id,
        'returned_in',
        r.quantity,
        'POS refund ' || v_sale.receipt_number,
        NULL,
        'pos_sale',
        p_sale_id
      );
      v_restock_count := v_restock_count + 1;
    END IF;

    INSERT INTO public.pos_refund_lines (
      business_id, refund_id, sale_id, sale_item_id, amount_minor, restocked
    ) VALUES (
      p_business_id, v_refund_id, p_sale_id, r.sale_item_id, r.line_total_minor, r.can_restock
    );
  END LOOP;

  SELECT count(*) INTO v_remaining
    FROM public.pos_sale_items i
   WHERE i.sale_id = p_sale_id AND i.business_id = p_business_id
     AND NOT EXISTS (
       SELECT 1 FROM public.pos_refund_lines rl
        WHERE rl.sale_id = p_sale_id AND rl.sale_item_id = i.id
     );
  v_new_status := CASE WHEN v_remaining = 0 THEN 'refunded' ELSE 'partially_refunded' END;

  IF v_new_status IS DISTINCT FROM v_sale.status THEN
    UPDATE public.pos_sales
       SET status = v_new_status
     WHERE id = p_sale_id AND business_id = p_business_id;
  END IF;

  PERFORM public.pos_audit_write(
    p_business_id,
    'pos.sale.refund',
    'pos_sales',
    p_sale_id,
    jsonb_build_object(
      'refund_id', v_refund_id,
      'receipt_number', v_sale.receipt_number,
      'shift_id', p_shift_id,
      'method', p_method,
      'amount_minor', v_amount::text,
      'reason', v_reason,
      'idempotency_key', p_idempotency_key,
      'line_count', v_requested,
      'restocked_lines', v_restock_count,
      'status', v_new_status
    )
  );

  RETURN jsonb_build_object(
    'id', v_refund_id,
    'sale_id', p_sale_id,
    'status', v_new_status,
    'amount_minor', v_amount::text,
    'replayed', false
  );
END
$refund_sale$;

ALTER FUNCTION public.pos_refund_sale(uuid, uuid, uuid, uuid[], text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_refund_sale(uuid, uuid, uuid, uuid[], text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_refund_sale(uuid, uuid, uuid, uuid[], text, text, text) TO authenticated;

DO $post$
DECLARE
  v_close_def text;
  v_refund_def text;
BEGIN
  IF to_regprocedure('public.pos_record_cash_movement(uuid,uuid,text,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_323_POSTCONDITION: pos_record_cash_movement missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff_permissions sp WHERE sp.key = 'pos.cash.movement') THEN
    RAISE EXCEPTION 'MIGRATION_323_POSTCONDITION: pos.cash.movement permission missing';
  END IF;
  IF has_function_privilege('anon', 'public.pos_record_cash_movement(uuid,uuid,text,text,text,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.pos_record_cash_movement(uuid,uuid,text,text,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.pos_record_cash_movement(uuid,uuid,text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MIGRATION_323_POSTCONDITION: grants are not as expected on pos_record_cash_movement';
  END IF;
  SELECT pg_get_functiondef('public.pos_close_shift(uuid,uuid,text,text,text)'::regprocedure) INTO v_close_def;
  IF position('pos_cash_movements' in v_close_def) = 0 OR position('FROM public.pos_refunds r' in v_close_def) = 0 THEN
    RAISE EXCEPTION 'MIGRATION_323_POSTCONDITION: pos_close_shift not updated for cash movements';
  END IF;
  SELECT pg_get_functiondef('public.pos_refund_sale(uuid,uuid,uuid,uuid[],text,text,text)'::regprocedure) INTO v_refund_def;
  IF position('pos_cash_movements' in v_refund_def) = 0 THEN
    RAISE EXCEPTION 'MIGRATION_323_POSTCONDITION: pos_refund_sale not updated for cash movements';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
