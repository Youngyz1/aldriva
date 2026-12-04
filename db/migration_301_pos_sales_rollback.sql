-- migration_301_pos_sales_rollback.sql (prepared, not applied)
-- Fail-closed: refuses if any sale, sale line or payment row exists.
-- Sales are financial records; this script never deletes them.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
DECLARE v_n bigint;
BEGIN
  IF to_regclass('public.pos_sales') IS NULL
     OR to_regclass('public.pos_sale_items') IS NULL
     OR to_regclass('public.pos_sale_payments') IS NULL THEN
    RAISE EXCEPTION 'ROLLBACK_301_REFUSED: expected 301 tables are not all present';
  END IF;
  SELECT count(*) INTO v_n FROM public.pos_sale_payments;
  IF v_n > 0 THEN RAISE EXCEPTION 'ROLLBACK_301_REFUSED: pos_sale_payments has % rows', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.pos_sale_items;
  IF v_n > 0 THEN RAISE EXCEPTION 'ROLLBACK_301_REFUSED: pos_sale_items has % rows', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.pos_sales;
  IF v_n > 0 THEN RAISE EXCEPTION 'ROLLBACK_301_REFUSED: pos_sales has % rows', v_n; END IF;
END
$pre$;

DROP TRIGGER IF EXISTS trg_pos_settings_currency_lock ON public.pos_settings;

DROP TABLE public.pos_sale_payments;
DROP TABLE public.pos_sale_items;
DROP TABLE public.pos_sales;

DROP FUNCTION public.pos_settings_currency_lock();
DROP FUNCTION public.pos_sale_payments_guard();
DROP FUNCTION public.pos_sale_items_guard();
DROP FUNCTION public.pos_sales_guard();

DO $post$
BEGIN
  IF to_regclass('public.pos_sales') IS NOT NULL
     OR to_regclass('public.pos_sale_items') IS NOT NULL
     OR to_regclass('public.pos_sale_payments') IS NOT NULL
     OR to_regprocedure('public.pos_sales_guard()') IS NOT NULL
     OR to_regprocedure('public.pos_sale_items_guard()') IS NOT NULL
     OR to_regprocedure('public.pos_sale_payments_guard()') IS NOT NULL
     OR to_regprocedure('public.pos_settings_currency_lock()') IS NOT NULL THEN
    RAISE EXCEPTION 'ROLLBACK_301_POSTCONDITION: objects still present';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger
             WHERE tgrelid = 'public.pos_settings'::regclass
               AND tgname = 'trg_pos_settings_currency_lock') THEN
    RAISE EXCEPTION 'ROLLBACK_301_POSTCONDITION: currency lock trigger still present';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
