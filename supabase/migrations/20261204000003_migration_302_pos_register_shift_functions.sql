-- migration_302_pos_register_shift_functions.sql (applied by hand to staging on 2026-12-04)
-- Adds the only write paths for registers and shifts:
--   pos_create_register, pos_open_shift, pos_close_shift
-- All three are SECURITY DEFINER, owned by postgres, executable by authenticated only.
-- Money arrives and leaves as text (minor units), never as JSON numbers.
-- service_role is deliberately NOT granted on any of the three functions: each one needs a
-- signed-in user, because the cashier comes from auth.uid() and the audit trail records that
-- user. A service-role call carries no user and must not be able to open or close shifts.
-- Scope: this is the ONLINE path (needs auth.uid() and writes directly). Offline shift open/close
-- with later sync (pos-design.md section 7) is Phase 7 and is not implemented here.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
BEGIN
  IF to_regclass('public.pos_registers') IS NULL
     OR to_regclass('public.pos_shifts') IS NULL
     OR to_regclass('public.pos_sales') IS NULL
     OR to_regclass('public.pos_sale_payments') IS NULL
     OR to_regclass('public.pos_settings') IS NULL
     OR to_regclass('public.staff_members') IS NULL
     OR to_regclass('public.businesses') IS NULL
     OR to_regclass('public.pos_shifts_one_open_per_register') IS NULL
     OR to_regprocedure('public.pos_can_manage(uuid,uuid)') IS NULL
     OR to_regprocedure('public.staff_has_permission(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public.pos_audit_write(uuid,text,text,uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_302_PRECONDITION: 288, 300 and 301 must be applied';
  END IF;
  IF to_regprocedure('public.pos_create_register(uuid,uuid,uuid,text,text)') IS NOT NULL
     OR to_regprocedure('public.pos_open_shift(uuid,uuid,text,text)') IS NOT NULL
     OR to_regprocedure('public.pos_close_shift(uuid,uuid,text,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_302_PRECONDITION: one of the 302 functions already exists';
  END IF;
END
$pre$;

-- 1) Create a register -------------------------------------------------------
CREATE FUNCTION public.pos_create_register(
  p_business_id uuid,
  p_branch_id uuid,
  p_default_location_id uuid,
  p_code text,
  p_name text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_code text;
  v_name text;
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_business_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id)
     OR NOT public.pos_can_manage(p_business_id, p_branch_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  v_code := upper(btrim(coalesce(p_code, '')));
  v_name := btrim(coalesce(p_name, ''));
  IF p_default_location_id IS NULL
     OR v_code !~ '^[A-Z0-9]{1,8}$'
     OR char_length(v_name) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid register details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;

  BEGIN
    INSERT INTO public.pos_registers (business_id, branch_id, default_location_id, code, name, created_by)
    VALUES (p_business_id, p_branch_id, p_default_location_id, v_code, v_name, auth.uid())
    RETURNING id INTO v_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'Register code already used' USING ERRCODE = '23505', HINT = 'pos_register_code_taken';
    WHEN foreign_key_violation THEN
      RAISE EXCEPTION 'Invalid register details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END;

  PERFORM public.pos_audit_write(
    p_business_id, 'pos.register.create', 'pos_registers', v_id,
    jsonb_build_object('code', v_code, 'name', v_name, 'branch_id', p_branch_id,
                       'default_location_id', p_default_location_id)
  );

  RETURN jsonb_build_object(
    'id', v_id, 'code', v_code, 'name', v_name, 'status', 'active',
    'branch_id', p_branch_id, 'default_location_id', p_default_location_id
  );
END
$fn$;

-- 2) Open a shift ------------------------------------------------------------
CREATE FUNCTION public.pos_open_shift(
  p_business_id uuid,
  p_register_id uuid,
  p_opening_float_minor text,
  p_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_reg public.pos_registers%ROWTYPE;
  v_existing public.pos_shifts%ROWTYPE;
  v_currency char(3);
  v_float bigint;
  v_staff uuid;
  v_id uuid;
  v_opened timestamptz;
  v_constraint text;
BEGIN
  IF auth.uid() IS NULL OR p_business_id IS NULL OR p_register_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 100
     OR coalesce(nullif(btrim(p_opening_float_minor), ''), '0') !~ '^[0-9]{1,15}$' THEN
    RAISE EXCEPTION 'Invalid shift details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;
  v_float := coalesce(nullif(btrim(p_opening_float_minor), ''), '0')::bigint;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('pos_open_shift:' || p_business_id::text || ':' || p_idempotency_key, 0));

  -- Replay: same key, same cashier, same register returns the shift already opened.
  SELECT * INTO v_existing FROM public.pos_shifts s
   WHERE s.business_id = p_business_id AND s.open_idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.cashier_user_id = auth.uid() AND v_existing.register_id = p_register_id THEN
      RETURN jsonb_build_object(
        'id', v_existing.id, 'register_id', v_existing.register_id, 'status', v_existing.status,
        'currency', v_existing.currency, 'opening_float_minor', v_existing.opening_float_minor::text,
        'opened_at', v_existing.opened_at, 'replayed', true);
    END IF;
    RAISE EXCEPTION 'Request key already used' USING ERRCODE = '23505', HINT = 'pos_key_conflict';
  END IF;

  SELECT * INTO v_reg FROM public.pos_registers r
   WHERE r.id = p_register_id AND r.business_id = p_business_id;
  IF NOT FOUND
     OR NOT public.staff_has_permission(p_business_id, 'pos.shift.open', v_reg.branch_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF v_reg.status <> 'active' THEN
    RAISE EXCEPTION 'Register is archived' USING ERRCODE = '23514', HINT = 'pos_register_inactive';
  END IF;

  SELECT st.currency INTO v_currency FROM public.pos_settings st WHERE st.business_id = p_business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POS settings are missing' USING ERRCODE = '23514', HINT = 'pos_settings_missing';
  END IF;

  SELECT sm.id INTO v_staff FROM public.staff_members sm
   WHERE sm.business_id = p_business_id AND sm.auth_user_id = auth.uid() AND sm.status = 'active'
   ORDER BY sm.created_at
   LIMIT 1;

  BEGIN
    INSERT INTO public.pos_shifts (
      business_id, register_id, branch_id, cashier_user_id, staff_member_id,
      currency, opening_float_minor, open_idempotency_key
    ) VALUES (
      p_business_id, p_register_id, v_reg.branch_id, auth.uid(), v_staff,
      v_currency, v_float, p_idempotency_key
    ) RETURNING id, opened_at INTO v_id, v_opened;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint = 'pos_shifts_one_open_per_register' THEN
        RAISE EXCEPTION 'This register already has an open shift' USING ERRCODE = '23505', HINT = 'pos_register_busy';
      ELSIF v_constraint = 'pos_shifts_open_key_uq' THEN
        RAISE EXCEPTION 'Request key already used' USING ERRCODE = '23505', HINT = 'pos_key_conflict';
      END IF;
      RAISE;
  END;

  PERFORM public.pos_audit_write(
    p_business_id, 'pos.shift.open', 'pos_shifts', v_id,
    jsonb_build_object('register_id', p_register_id, 'currency', v_currency,
                       'opening_float_minor', v_float::text)
  );

  RETURN jsonb_build_object(
    'id', v_id, 'register_id', p_register_id, 'status', 'open', 'currency', v_currency,
    'opening_float_minor', v_float::text, 'opened_at', v_opened, 'replayed', false
  );
END
$fn$;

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

-- Ownership and grants ---------------------------------------------------------
ALTER FUNCTION public.pos_create_register(uuid, uuid, uuid, text, text) OWNER TO postgres;
ALTER FUNCTION public.pos_open_shift(uuid, uuid, text, text) OWNER TO postgres;
ALTER FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.pos_create_register(uuid, uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_open_shift(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_close_shift(uuid, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.pos_create_register(uuid, uuid, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pos_open_shift(uuid, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pos_close_shift(uuid, uuid, text, text, text) TO authenticated;

DO $post$
DECLARE
  v_sig text;
BEGIN
  IF to_regprocedure('public.pos_create_register(uuid,uuid,uuid,text,text)') IS NULL
     OR to_regprocedure('public.pos_open_shift(uuid,uuid,text,text)') IS NULL
     OR to_regprocedure('public.pos_close_shift(uuid,uuid,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_302_POSTCONDITION: functions missing';
  END IF;
  FOREACH v_sig IN ARRAY ARRAY[
    'public.pos_create_register(uuid,uuid,uuid,text,text)',
    'public.pos_open_shift(uuid,uuid,text,text)',
    'public.pos_close_shift(uuid,uuid,text,text,text)'
  ] LOOP
    IF has_function_privilege('anon', v_sig, 'EXECUTE')
       OR has_function_privilege('service_role', v_sig, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'MIGRATION_302_POSTCONDITION: grants are not as expected on %', v_sig;
    END IF;
  END LOOP;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
