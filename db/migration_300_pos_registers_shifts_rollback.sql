-- migration_300_pos_registers_shifts_rollback.sql (prepared, not applied)
-- Fail-closed: refuses if migration 301 is still applied, or if any register, shift,
-- receipt counter or receipt header/footer text exists. Roll back 301 first.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
DECLARE v_n bigint;
BEGIN
  IF to_regclass('public.pos_sales') IS NOT NULL THEN
    RAISE EXCEPTION 'ROLLBACK_300_REFUSED: pos_sales exists; roll back migration 301 first';
  END IF;
  IF to_regclass('public.pos_registers') IS NULL
     OR to_regclass('public.pos_shifts') IS NULL
     OR to_regclass('public.pos_receipt_sequences') IS NULL THEN
    RAISE EXCEPTION 'ROLLBACK_300_REFUSED: expected 300 tables are not all present';
  END IF;
  SELECT count(*) INTO v_n FROM public.pos_registers;
  IF v_n > 0 THEN RAISE EXCEPTION 'ROLLBACK_300_REFUSED: pos_registers has % rows', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.pos_shifts;
  IF v_n > 0 THEN RAISE EXCEPTION 'ROLLBACK_300_REFUSED: pos_shifts has % rows', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.pos_receipt_sequences;
  IF v_n > 0 THEN RAISE EXCEPTION 'ROLLBACK_300_REFUSED: pos_receipt_sequences has % rows', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.pos_settings
   WHERE receipt_header IS NOT NULL OR receipt_footer IS NOT NULL;
  IF v_n > 0 THEN RAISE EXCEPTION 'ROLLBACK_300_REFUSED: % pos_settings rows hold receipt header/footer text', v_n; END IF;
END
$pre$;

DROP TABLE public.pos_receipt_sequences;
DROP TABLE public.pos_shifts;
DROP TABLE public.pos_registers;

ALTER TABLE public.pos_settings
  DROP COLUMN IF EXISTS receipt_header,
  DROP COLUMN IF EXISTS receipt_footer;

DROP FUNCTION public.pos_shift_guard();
DROP FUNCTION public.pos_register_guard();

DO $post$
BEGIN
  IF to_regclass('public.pos_registers') IS NOT NULL
     OR to_regclass('public.pos_shifts') IS NOT NULL
     OR to_regclass('public.pos_receipt_sequences') IS NOT NULL
     OR to_regprocedure('public.pos_register_guard()') IS NOT NULL
     OR to_regprocedure('public.pos_shift_guard()') IS NOT NULL THEN
    RAISE EXCEPTION 'ROLLBACK_300_POSTCONDITION: objects still present';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'pos_settings'
               AND column_name IN ('receipt_header','receipt_footer')) THEN
    RAISE EXCEPTION 'ROLLBACK_300_POSTCONDITION: receipt columns still present';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
