-- migration_322_pos_refunds_rollback.sql
-- Fail-closed rollback for migration 322 (POS refunds).
-- Restores previous pos_close_shift (302) exactly and refuses if any refund exists.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
BEGIN
  IF to_regclass('public.pos_refunds') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_322_ROLLBACK_PRECONDITION: pos_refunds missing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pos_refunds LIMIT 1) THEN
    RAISE EXCEPTION 'MIGRATION_322_ROLLBACK_BLOCKED: refund rows exist';
  END IF;
END
$pre$;

DROP FUNCTION IF EXISTS public.pos_refund_sale(uuid, uuid, uuid, uuid[], text, text, text);

DROP TRIGGER IF EXISTS trg_pos_refund_lines_guard ON public.pos_refund_lines;
DROP TRIGGER IF EXISTS trg_pos_refunds_guard ON public.pos_refunds;
DROP FUNCTION IF EXISTS public.pos_refund_lines_guard();
DROP FUNCTION IF EXISTS public.pos_refunds_guard();

DROP TABLE IF EXISTS public.pos_refund_lines;
DROP TABLE IF EXISTS public.pos_refunds;

DROP FUNCTION IF EXISTS public.pos_close_shift(uuid, uuid, text, text, text);
-- 3) Close a shift -----------------------------------------------------------
-- The cashier who owns the shift closes it (status 'closed', count required).
-- Someone holding pos.shift.manage can close another person's shift (status
-- 'force_closed', reason required, count optional) so a stuck shift never blocks a register.
-- Expected cash = opening float + captured cash payments of completed sales in the shift.
-- Voids and refunds arrive in Phase 4, which must extend this formula.
CREATE FUNCTION public.pos_close_shift(
  p_business_id uuid,
  p_shift_id uuid,
  p_counted_cash_minor text,
  p_difference_reason text,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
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
     AND sa.status = 'completed' AND p.method = 'cash' AND p.status = 'captured';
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
$fn$;



ALTER FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_close_shift(uuid, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) TO authenticated;

DO $post$
DECLARE
  v_close_def text;
BEGIN
  IF to_regprocedure('public.pos_refund_sale(uuid,uuid,uuid,uuid[],text,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_322_ROLLBACK_POSTCONDITION: pos_refund_sale still exists';
  END IF;
  IF to_regclass('public.pos_refunds') IS NOT NULL OR to_regclass('public.pos_refund_lines') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_322_ROLLBACK_POSTCONDITION: refund tables still exist';
  END IF;
  SELECT pg_get_functiondef('public.pos_close_shift(uuid,uuid,text,text,text)'::regprocedure) INTO v_close_def;
  IF position('partially_refunded' in v_close_def) <> 0 OR position('FROM public.pos_refunds r' in v_close_def) <> 0 THEN
    RAISE EXCEPTION 'MIGRATION_322_ROLLBACK_POSTCONDITION: pos_close_shift not restored';
  END IF;
  IF has_function_privilege('anon', 'public.pos_close_shift(uuid,uuid,text,text,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.pos_close_shift(uuid,uuid,text,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.pos_close_shift(uuid,uuid,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MIGRATION_322_ROLLBACK_POSTCONDITION: grants are not as expected on pos_close_shift';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
