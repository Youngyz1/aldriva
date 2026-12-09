-- migration_321_pos_void_sale_rollback.sql
-- Fail-closed rollback for migration 321 (pos_void_sale).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
BEGIN
  IF to_regclass('public.pos_sales') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_321_ROLLBACK_PRECONDITION: pos_sales missing';
  END IF;
END
$pre$;

DROP FUNCTION IF EXISTS public.pos_void_sale(uuid, uuid, text, text);

DO $post$
BEGIN
  IF to_regprocedure('public.pos_void_sale(uuid,uuid,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_321_ROLLBACK_POSTCONDITION: pos_void_sale still exists';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';