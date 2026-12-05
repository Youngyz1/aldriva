-- migration_306_pos_sellable_catalog_rollback.sql
-- Rollback for migration 306. The function is read-only and holds no data, so this only drops it
-- and checks that it is gone. Roll back the selling screen first if it is already deployed.
BEGIN;

DO $rb$
BEGIN
  DROP FUNCTION IF EXISTS public.pos_sellable_catalog(uuid, uuid, text, integer, integer);

  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'pos_sellable_catalog') THEN
    RAISE EXCEPTION 'MIGRATION_306_ROLLBACK_FAILED: function still exists';
  END IF;
END
$rb$;

COMMIT;

NOTIFY pgrst, 'reload schema';
