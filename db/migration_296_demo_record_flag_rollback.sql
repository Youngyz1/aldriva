-- migration_296_demo_record_flag_rollback.sql
--
-- Rollback for migration_296_demo_record_flag.sql.
-- Restores get_total_raised() to the migration 41 definition (published,
-- non-deleted campaigns, no demo filter) and drops the is_demo columns.
--
-- Fail-closed: refuses to run while any row is still flagged is_demo = true,
-- because dropping the column would silently make a blocked sample record
-- payable again. Clear the flags first if you really mean to roll back.

BEGIN;

DO $pre$
DECLARE
  v_demo_fundraisers bigint;
  v_demo_events bigint;
BEGIN
  SELECT count(*) INTO v_demo_fundraisers
  FROM public.fundraisers
  WHERE is_demo = true;

  SELECT count(*) INTO v_demo_events
  FROM public.events
  WHERE is_demo = true;

  IF v_demo_fundraisers > 0 OR v_demo_events > 0 THEN
    RAISE EXCEPTION
      'Refusing rollback: % fundraiser(s) and % event(s) still have is_demo = true',
      v_demo_fundraisers, v_demo_events;
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.get_total_raised()
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(raised), 0)
  FROM public.fundraisers
  WHERE deleted_at IS NULL AND status = 'published';
$$;

GRANT EXECUTE ON FUNCTION public.get_total_raised() TO anon, authenticated, service_role;

ALTER TABLE public.fundraisers DROP COLUMN IF EXISTS is_demo;
ALTER TABLE public.events DROP COLUMN IF EXISTS is_demo;

NOTIFY pgrst, 'reload schema';

COMMIT;
