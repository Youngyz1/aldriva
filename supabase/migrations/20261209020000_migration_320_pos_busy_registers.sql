-- migration_320_pos_busy_registers.sql (applied by hand to staging)
-- Returns the register ids that currently have an open shift in this business, for the picker
-- "in use" badge. Read-only: ids only (no cashier, no time, no amount). The caller must be a
-- signed-in staff member who can view the register's branch.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
BEGIN
  IF to_regclass('public.pos_registers') IS NULL
     OR to_regclass('public.pos_shifts') IS NULL
     OR to_regprocedure('public.pos_can_view(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_320_PRECONDITION: 288 and 300 must be applied';
  END IF;
  IF to_regprocedure('public.pos_list_busy_registers(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_320_PRECONDITION: pos_list_busy_registers already exists';
  END IF;
END
$pre$;

CREATE FUNCTION public.pos_list_busy_registers(p_business_id uuid)
RETURNS TABLE(register_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  IF auth.uid() IS NULL OR p_business_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- pos_can_view is SECURITY INVOKER (migration 288) but runs here inside this SECURITY
  -- DEFINER function, so it evaluates auth.uid() of the caller (the invoker identity),
  -- not the function owner. Passing r.branch_id keeps the check branch-aware.
  RETURN QUERY
  SELECT DISTINCT s.register_id
    FROM public.pos_shifts s
    JOIN public.pos_registers r
      ON r.id = s.register_id
     AND r.business_id = s.business_id
   WHERE s.business_id = p_business_id
     AND s.status = 'open'
     AND r.status = 'active'
     AND public.pos_can_view(p_business_id, r.branch_id);
END
$fn$;

ALTER FUNCTION public.pos_list_busy_registers(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.pos_list_busy_registers(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_list_busy_registers(uuid) TO authenticated;

DO $post$
DECLARE
  v_sig text := 'public.pos_list_busy_registers(uuid)';
BEGIN
  IF to_regprocedure(v_sig) IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_320_POSTCONDITION: function missing';
  END IF;
  IF has_function_privilege('anon', v_sig, 'EXECUTE')
     OR has_function_privilege('service_role', v_sig, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_sig, 'EXECUTE') THEN
    RAISE EXCEPTION 'MIGRATION_320_POSTCONDITION: grants are not as expected on %', v_sig;
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
