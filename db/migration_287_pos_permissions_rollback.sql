-- migration_287_pos_permissions_rollback.sql
-- DRAFT ONLY. DO NOT APPLY WITHOUT OWNER APPROVAL.
-- Fail-closed rollback for migration 287 (POS permissions).
--
-- Refuses if any pos_* table exists (288+ objects depend on these keys). This
-- rollback removes only the 15 pos.* permission keys and their role grants;
-- it does not touch the domain CHECK (281 owns it).

BEGIN;

DO $pre$
DECLARE
  v_pos_table text;
BEGIN
  SELECT c.relname INTO v_pos_table
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind IN ('r','p','v','m','f')
     AND c.relname LIKE 'pos\_%' ESCAPE '\'
   ORDER BY c.relname
   LIMIT 1;
  IF v_pos_table IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_287_ROLLBACK_BLOCKED: pos_* relation exists (%). Drop dependent POS objects/migrations before rolling back 287.', v_pos_table;
  END IF;

  IF to_regclass('public.staff_permissions') IS NULL
     OR to_regclass('public.staff_role_permissions') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_287_ROLLBACK_PRECONDITION: staff permission tables missing';
  END IF;
END
$pre$;

DELETE FROM public.staff_role_permissions srp
USING public.staff_permissions sp
WHERE srp.permission_id = sp.id
  AND sp.key IN (
    'pos.view','pos.sell','pos.custom_item','pos.discount.override','pos.price.override',
    'pos.refund','pos.void','pos.shift.open','pos.shift.close','pos.shift.manage',
    'pos.sales.view_own','pos.sales.view_all','pos.reports.view','pos.settings.manage','pos.sync.review'
  );

DELETE FROM public.staff_permissions
WHERE key IN (
  'pos.view','pos.sell','pos.custom_item','pos.discount.override','pos.price.override',
  'pos.refund','pos.void','pos.shift.open','pos.shift.close','pos.shift.manage',
  'pos.sales.view_own','pos.sales.view_all','pos.reports.view','pos.settings.manage','pos.sync.review'
);

COMMIT;

NOTIFY pgrst, 'reload schema';
