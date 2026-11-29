-- migration_287_pos_permissions_verification.sql
-- DRAFT ONLY. Read-only verification for migration 287.
-- One result set, ok=true per row. Delta-based count (supply 282 may or may not
-- have applied before 287).

SELECT '281_domain_has_pos_supply_loyalty' AS check_name,
       EXISTS (
         SELECT 1 FROM pg_constraint c
         WHERE c.conrelid = 'public.staff_permissions'::regclass
           AND c.conname = 'staff_permissions_domain_check'
           AND pg_get_constraintdef(c.oid) LIKE '%''pos''%'
           AND pg_get_constraintdef(c.oid) LIKE '%''supply''%'
           AND pg_get_constraintdef(c.oid) LIKE '%''loyalty''%'
       ) AS ok
UNION ALL
SELECT '281_core_exists',
       to_regprocedure('public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)') IS NOT NULL
UNION ALL
SELECT 'platform_roles_exactly_once_each',
       (SELECT count(*) FROM public.staff_roles WHERE role_scope='platform' AND is_active AND platform_role='owner') = 1
       AND (SELECT count(*) FROM public.staff_roles WHERE role_scope='platform' AND is_active AND platform_role='admin') = 1
       AND (SELECT count(*) FROM public.staff_roles WHERE role_scope='platform' AND is_active AND platform_role='manager') = 1
       AND (SELECT count(*) FROM public.staff_roles WHERE role_scope='platform' AND is_active AND platform_role='viewer') = 1
UNION ALL
SELECT 'pos_exactly_15_keys_total',
       (SELECT count(*) FROM public.staff_permissions WHERE key LIKE 'pos.%') = 15
UNION ALL
SELECT 'pos_15_expected_keys_present',
       (SELECT count(*) FROM public.staff_permissions WHERE key IN (
         'pos.view','pos.sell','pos.custom_item','pos.discount.override','pos.price.override',
         'pos.refund','pos.void','pos.shift.open','pos.shift.close','pos.shift.manage',
         'pos.sales.view_own','pos.sales.view_all','pos.reports.view','pos.settings.manage','pos.sync.review'
       )) = 15
UNION ALL
SELECT 'pos_keys_domain_is_pos',
       NOT EXISTS (
         SELECT 1 FROM public.staff_permissions
         WHERE key LIKE 'pos.%' AND domain IS DISTINCT FROM 'pos'
       )
UNION ALL
SELECT 'owner_has_15_pos_keys',
       (SELECT count(DISTINCT sp.key)
          FROM public.staff_roles r
          JOIN public.staff_role_permissions srp ON srp.role_id = r.id
          JOIN public.staff_permissions sp ON sp.id = srp.permission_id
         WHERE r.role_scope='platform' AND r.platform_role='owner' AND sp.key LIKE 'pos.%') = 15
UNION ALL
SELECT 'admin_has_15_pos_keys',
       (SELECT count(DISTINCT sp.key)
          FROM public.staff_roles r
          JOIN public.staff_role_permissions srp ON srp.role_id = r.id
          JOIN public.staff_permissions sp ON sp.id = srp.permission_id
         WHERE r.role_scope='platform' AND r.platform_role='admin' AND sp.key LIKE 'pos.%') = 15
UNION ALL
SELECT 'manager_has_15_pos_keys',
       (SELECT count(DISTINCT sp.key)
          FROM public.staff_roles r
          JOIN public.staff_role_permissions srp ON srp.role_id = r.id
          JOIN public.staff_permissions sp ON sp.id = srp.permission_id
         WHERE r.role_scope='platform' AND r.platform_role='manager' AND sp.key LIKE 'pos.%') = 15
UNION ALL
SELECT 'viewer_has_0_pos_keys',
       NOT EXISTS (
         SELECT 1
           FROM public.staff_roles r
           JOIN public.staff_role_permissions srp ON srp.role_id = r.id
           JOIN public.staff_permissions sp ON sp.id = srp.permission_id
          WHERE r.role_scope='platform' AND r.platform_role='viewer' AND sp.key LIKE 'pos.%'
       )
UNION ALL
SELECT 'viewer_pos_subset_of_manager',
       NOT EXISTS (
         SELECT 1
         FROM public.staff_role_permissions v
         JOIN public.staff_roles vr ON vr.id = v.role_id AND vr.role_scope='platform' AND vr.platform_role='viewer'
         JOIN public.staff_permissions sp ON sp.id = v.permission_id AND sp.key LIKE 'pos.%'
         WHERE NOT EXISTS (
           SELECT 1
           FROM public.staff_role_permissions m
           JOIN public.staff_roles mr ON mr.id = m.role_id AND mr.role_scope='platform' AND mr.platform_role='manager'
           WHERE m.permission_id = v.permission_id
         )
       )
UNION ALL
SELECT 'manager_pos_subset_of_admin',
       NOT EXISTS (
         SELECT 1
         FROM public.staff_role_permissions m
         JOIN public.staff_roles mr ON mr.id = m.role_id AND mr.role_scope='platform' AND mr.platform_role='manager'
         JOIN public.staff_permissions sp ON sp.id = m.permission_id AND sp.key LIKE 'pos.%'
         WHERE NOT EXISTS (
           SELECT 1
           FROM public.staff_role_permissions a
           JOIN public.staff_roles ar ON ar.id = a.role_id AND ar.role_scope='platform' AND ar.platform_role='admin'
           WHERE a.permission_id = m.permission_id
         )
       )
UNION ALL
SELECT 'no_entity_role_permission_defaults_for_pos',
       NOT EXISTS (
         SELECT 1
         FROM public.entity_role_permission_defaults d
         CROSS JOIN LATERAL unnest(COALESCE(d.permission_keys, ARRAY[]::text[])) AS k(permission_key)
         WHERE k.permission_key LIKE 'pos.%'
       )
UNION ALL
SELECT 'total_staff_permissions_gte_77',
       -- 62 baseline + 15 POS; supply 282 may add 3 more. Delta check is authoritative above.
       (SELECT count(*) FROM public.staff_permissions) >= 77;
