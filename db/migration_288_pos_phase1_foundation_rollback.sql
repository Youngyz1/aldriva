-- migration_288_pos_phase1_foundation_rollback.sql
-- DRAFT ONLY. DO NOT APPLY WITHOUT OWNER APPROVAL.
-- Fail-closed rollback for migration 288 (POS Phase 1 foundation).
--
-- Exact drop order (requested): drop the three tables first, then helper and
-- trigger functions. Policies depend on pos_can_view/pos_can_manage, so tables
-- (and their policies) must go before those functions. RPCs depend on helpers
-- and pos_audit_write; they are dropped after tables and before helper/trigger
-- functions.
--
-- Refuses if any pos_* relation/function exists outside the 288-owned set.

BEGIN;

DO $pre$
DECLARE
  v_bad text;
BEGIN
  SELECT c.relname INTO v_bad
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname LIKE 'pos\_%' ESCAPE '\'
     AND c.relname NOT IN ('pos_settings', 'pos_sellable_inventory_links', 'pos_audit_logs')
   ORDER BY c.relname
   LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_288_ROLLBACK_BLOCKED: unexpected pos_* relation exists (%). Roll back dependent POS migrations first.', v_bad;
  END IF;

  SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' INTO v_bad
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname LIKE 'pos\_%' ESCAPE '\'
     AND p.proname NOT IN (
       'pos_touch_updated_at', 'pos_audit_logs_immutable', 'pos_audit_logs_block_truncate',
       'pos_sellable_link_guard', 'pos_audit_write', 'pos_can_manage', 'pos_can_view',
       'pos_upsert_settings', 'pos_upsert_sellable_link', 'pos_unlink_sellable'
     )
   ORDER BY 1
   LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_288_ROLLBACK_BLOCKED: unexpected pos_* function exists (%). Roll back dependent POS migrations first.', v_bad;
  END IF;
END
$pre$;

-- 1) Tables first (drops policies/triggers on these tables; policies depend on pos_can_view/pos_can_manage).
DROP TABLE IF EXISTS public.pos_sellable_inventory_links;
DROP TABLE IF EXISTS public.pos_audit_logs;
DROP TABLE IF EXISTS public.pos_settings;

-- 2) RPCs (depend on helpers/audit write).
DROP FUNCTION IF EXISTS public.pos_unlink_sellable(uuid, text, uuid);
DROP FUNCTION IF EXISTS public.pos_upsert_sellable_link(uuid, text, uuid, uuid, uuid, boolean);
DROP FUNCTION IF EXISTS public.pos_upsert_settings(uuid, text, boolean, integer, text, text, boolean, boolean);

-- 3) Helper and audit-write functions.
DROP FUNCTION IF EXISTS public.pos_can_view(uuid, uuid);
DROP FUNCTION IF EXISTS public.pos_can_manage(uuid, uuid);
DROP FUNCTION IF EXISTS public.pos_audit_write(uuid, text, text, uuid, jsonb);

-- 4) Trigger/helper functions.
DROP FUNCTION IF EXISTS public.pos_sellable_link_guard();
DROP FUNCTION IF EXISTS public.pos_audit_logs_block_truncate();
DROP FUNCTION IF EXISTS public.pos_audit_logs_immutable();
DROP FUNCTION IF EXISTS public.pos_touch_updated_at();

COMMIT;

NOTIFY pgrst, 'reload schema';
