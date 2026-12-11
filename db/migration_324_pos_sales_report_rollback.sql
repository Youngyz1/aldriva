-- migration_324_pos_sales_report_rollback.sql
-- Fail-closed rollback for migration 324 (POS sales report).
-- The migration only adds one read-only function, so dropping it is complete.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_get_pos_sales_report(uuid,date,date,text,uuid,uuid,uuid)') IS NULL
     AND to_regprocedure('public.pos_get_pos_sales_report_context(uuid)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_324_ROLLBACK_PRECONDITION: report functions missing';
  END IF;
END
$pre$;

DROP FUNCTION IF EXISTS public.pos_get_pos_sales_report(uuid, date, date, text, uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.pos_get_pos_sales_report_context(uuid);

DO $post$
BEGIN
  IF to_regprocedure('public.pos_get_pos_sales_report(uuid,date,date,text,uuid,uuid,uuid)') IS NOT NULL
     OR to_regprocedure('public.pos_get_pos_sales_report_context(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_324_ROLLBACK_POSTCONDITION: report functions still exist';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
