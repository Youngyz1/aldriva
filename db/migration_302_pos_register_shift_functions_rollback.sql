-- migration_302_pos_register_shift_functions_rollback.sql (DRAFT)
-- Removes the three register and shift functions added by 302.
-- Fail-closed: it refuses if a later POS function (303 or 305) exists, because those
-- depend on open shifts. Roll those back first. No table data is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
DECLARE v_bad text;
BEGIN
  SELECT p.proname INTO v_bad
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('pos_create_sale', 'pos_ensure_cashier_role')
   LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_302_ROLLBACK_BLOCKED: % exists. Roll back 303 and 305 first.', v_bad;
  END IF;
END
$pre$;

DROP FUNCTION IF EXISTS public.pos_close_shift(uuid, uuid, text, text, text);
DROP FUNCTION IF EXISTS public.pos_open_shift(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.pos_create_register(uuid, uuid, uuid, text, text);

DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public'
                AND p.proname IN ('pos_create_register', 'pos_open_shift', 'pos_close_shift')) THEN
    RAISE EXCEPTION 'MIGRATION_302_ROLLBACK_POSTCONDITION: a 302 function is still present';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
