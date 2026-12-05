-- migration_303_pos_create_sale_rollback.sql (DRAFT)
-- Removes pos_create_sale and pos_currency_exponent added by 303.
-- Fail-closed: it refuses while any sale exists, because pos_create_sale is the only
-- write path for sales and removing it must never happen on top of live sales data.
-- It also refuses while migration 305 (pos_ensure_cashier_role) is applied.
-- pos_sales is locked first, so no sale can commit between the check and the drops.
-- No table data is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

LOCK TABLE public.pos_sales IN SHARE ROW EXCLUSIVE MODE;

DO $pre$
BEGIN
  IF EXISTS (SELECT 1 FROM public.pos_sales) THEN
    RAISE EXCEPTION 'MIGRATION_303_ROLLBACK_BLOCKED: pos_sales already holds rows. Do not remove the sale function.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public'
                AND p.proname = 'pos_ensure_cashier_role') THEN
    RAISE EXCEPTION 'MIGRATION_303_ROLLBACK_BLOCKED: migration 305 is applied. Roll back 305 first.';
  END IF;
END
$pre$;

DROP FUNCTION IF EXISTS public.pos_create_sale(uuid, uuid, text, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.pos_currency_exponent(text);

DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public'
                AND p.proname IN ('pos_create_sale', 'pos_currency_exponent')) THEN
    RAISE EXCEPTION 'MIGRATION_303_ROLLBACK_POSTCONDITION: a 303 function is still present';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
