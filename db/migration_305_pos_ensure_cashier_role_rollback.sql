-- migration_305_pos_ensure_cashier_role_rollback.sql
-- Fail-closed rollback for migration 305. Drops the function only.
-- Refuses while any staff member still holds a business-level role named 'Cashier'.
-- Role and permission rows are left alone on purpose, because they may be in use.
BEGIN;

DO $rb$
BEGIN
  LOCK TABLE public.staff_member_roles IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT 1
               FROM public.staff_member_roles smr
               JOIN public.staff_roles r ON r.id = smr.role_id
              WHERE r.business_id IS NOT NULL AND r.name = 'Cashier') THEN
    RAISE EXCEPTION 'MIGRATION_305_ROLLBACK_REFUSED: staff members still hold a Cashier role';
  END IF;

  DROP FUNCTION IF EXISTS public.pos_ensure_cashier_role(uuid);

  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'pos_ensure_cashier_role') THEN
    RAISE EXCEPTION 'MIGRATION_305_ROLLBACK_FAILED: function still exists';
  END IF;
END
$rb$;

COMMIT;

NOTIFY pgrst, 'reload schema';
