-- migration_320_pos_busy_registers_rollback.sql
-- Removes the busy-register listing function added by migration 320.
-- Fail-closed: refuses if the function is missing in an unexpected state is not needed;
-- DROP IF EXISTS is safe and no later object depends on it. No table data is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
BEGIN
  -- Nothing to guard: 320 has no dependents. This block exists for the standard pre/post shape.
  NULL;
END
$pre$;

DROP FUNCTION IF EXISTS public.pos_list_busy_registers(uuid);

DO $post$
BEGIN
  IF to_regprocedure('public.pos_list_busy_registers(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_320_ROLLBACK_POSTCONDITION: pos_list_busy_registers is still present';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
