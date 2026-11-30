-- migration_287_pos_permissions.sql
-- DRAFT ONLY. DO NOT APPLY TO ANY DATABASE WITHOUT OWNER APPROVAL.
--
-- POS Phase 1 / D1: pos_permissions.
-- Adds 15 POS permission keys to public.staff_permissions and grants them to the
-- built-in owner/admin/manager roles (viewer: none), following migration 243.
-- No entity_role_permission_defaults changes. Does NOT touch the domain CHECK
-- (281 already expanded it to include pos/supply/loyalty).
--
-- Preconditions: migration 281 applied (domain CHECK includes pos/supply/loyalty;
-- inventory_apply_movement_core exists).
--
-- One transaction. Idempotent key/grant inserts (ON CONFLICT DO NOTHING).

BEGIN;

-- ---------------------------------------------------------------------------
-- 0) Preflight: 281 present + 4 built-in platform roles identifiable exactly once
-- ---------------------------------------------------------------------------
-- Built-in role identification follows migration 243 (db/migration_243_builtin_role_permissions.sql):
--   :32  WHERE role_scope = 'platform' AND is_active
--   :33    AND platform_role IN ('owner','admin','manager','viewer')) <> 4 THEN
--   :113 WHERE sr.role_scope = 'platform' AND sr.platform_role = 'viewer'
--   :117-128 same role_scope='platform' AND platform_role='owner/admin/manager/viewer'
DO $pre$
DECLARE
  v_domain_def text;
  v_core regprocedure;
  v_role_count int;
  v_role_name text;
  v_n int;
BEGIN
  SELECT pg_get_constraintdef(c.oid)
    INTO v_domain_def
    FROM pg_constraint c
   WHERE c.conrelid = 'public.staff_permissions'::regclass
     AND c.conname = 'staff_permissions_domain_check';

  IF v_domain_def IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_287_PRECONDITION: staff_permissions_domain_check not found';
  END IF;
  IF position('''pos''' in v_domain_def) = 0
     OR position('''supply''' in v_domain_def) = 0
     OR position('''loyalty''' in v_domain_def) = 0 THEN
    RAISE EXCEPTION 'MIGRATION_287_PRECONDITION: staff_permissions_domain_check missing pos/supply/loyalty (281 required): %', v_domain_def;
  END IF;

  v_core := to_regprocedure('public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)');
  IF v_core IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_287_PRECONDITION: inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid) not found (281 required)';
  END IF;

  IF to_regclass('public.staff_permissions') IS NULL
     OR to_regclass('public.staff_roles') IS NULL
     OR to_regclass('public.staff_role_permissions') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_287_PRECONDITION: staff permission tables missing';
  END IF;

  -- 243-identical identification: role_scope='platform', is_active, platform_role in (...)
  SELECT count(*) INTO v_role_count
    FROM public.staff_roles
   WHERE role_scope = 'platform'
     AND is_active
     AND platform_role IN ('owner','admin','manager','viewer');
  IF v_role_count <> 4 THEN
    RAISE EXCEPTION 'MIGRATION_287_PRECONDITION: expected 4 active platform roles (owner/admin/manager/viewer), found %', v_role_count;
  END IF;

  FOREACH v_role_name IN ARRAY ARRAY['owner','admin','manager','viewer'] LOOP
    SELECT count(*) INTO v_n
      FROM public.staff_roles
     WHERE role_scope = 'platform'
       AND is_active
       AND platform_role = v_role_name;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'MIGRATION_287_PRECONDITION: platform role % expected exactly once, found %', v_role_name, v_n;
    END IF;
  END LOOP;
END
$pre$;

-- ---------------------------------------------------------------------------
-- 1) Insert 15 POS keys (domain is generated from key prefix; no CHECK change)
-- ---------------------------------------------------------------------------
INSERT INTO public.staff_permissions (key, description) VALUES
  ('pos.view',              'View POS'),
  ('pos.sell',              'Create POS sales'),
  ('pos.custom_item',       'Add custom POS items'),
  ('pos.discount.override',  'Override POS discounts'),
  ('pos.price.override',    'Override POS prices'),
  ('pos.refund',            'Refund POS sales'),
  ('pos.void',              'Void POS sales'),
  ('pos.shift.open',        'Open POS shift'),
  ('pos.shift.close',       'Close POS shift'),
  ('pos.shift.manage',      'Manage POS shifts'),
  ('pos.sales.view_own',    'View own POS sales'),
  ('pos.sales.view_all',    'View all POS sales'),
  ('pos.reports.view',      'View POS reports'),
  ('pos.settings.manage',   'Manage POS settings'),
  ('pos.sync.review',       'Review POS sync anomalies')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2) Grants: owner/admin/manager get all 15; viewer gets none (243 pattern)
-- 243 identification: role_scope='platform' AND is_active AND platform_role IN (...).
-- ---------------------------------------------------------------------------
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.staff_roles r
JOIN public.staff_permissions p ON p.key IN (
  'pos.view','pos.sell','pos.custom_item','pos.discount.override','pos.price.override',
  'pos.refund','pos.void','pos.shift.open','pos.shift.close','pos.shift.manage',
  'pos.sales.view_own','pos.sales.view_all','pos.reports.view','pos.settings.manage','pos.sync.review'
)
WHERE r.role_scope = 'platform'
  AND r.is_active
  AND r.platform_role IN ('owner','admin','manager')
ON CONFLICT (role_id, permission_id) DO NOTHING;

COMMIT;

NOTIFY pgrst, 'reload schema';
