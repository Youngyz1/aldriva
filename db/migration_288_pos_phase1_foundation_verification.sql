-- migration_288_pos_phase1_foundation_verification.sql
-- DRAFT ONLY. Read-only verification for migration 288.
-- One result set, ok=true per row. Includes grants checked via aclexplode and
-- has_function_privilege.

WITH fn_grants AS (
  SELECT
    p.oid,
    p.proname,
    pg_get_function_identity_arguments(p.oid) AS args,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
    has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec,
    EXISTS (
      SELECT 1
      FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
    ) AS public_exec
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'pos_can_manage','pos_can_view',
      'pos_upsert_settings','pos_upsert_sellable_link','pos_unlink_sellable',
      'pos_audit_write','pos_touch_updated_at','pos_audit_logs_immutable','pos_audit_logs_block_truncate','pos_sellable_link_guard'
    )
)
SELECT '281_precondition_domain' AS check_name,
       EXISTS (
         SELECT 1 FROM pg_constraint c
         WHERE c.conrelid='public.staff_permissions'::regclass
           AND c.conname='staff_permissions_domain_check'
           AND pg_get_constraintdef(c.oid) LIKE '%''pos''%'
           AND pg_get_constraintdef(c.oid) LIKE '%''supply''%'
           AND pg_get_constraintdef(c.oid) LIKE '%''loyalty''%'
       ) AS ok
UNION ALL
SELECT '281_precondition_core',
       to_regprocedure('public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)') IS NOT NULL
UNION ALL
SELECT '287_pos_keys_present',
       (SELECT count(*) FROM public.staff_permissions WHERE key LIKE 'pos.%') >= 15
UNION ALL
SELECT 'pos_settings_exists', to_regclass('public.pos_settings') IS NOT NULL
UNION ALL
SELECT 'pos_sellable_inventory_links_exists', to_regclass('public.pos_sellable_inventory_links') IS NOT NULL
UNION ALL
SELECT 'pos_audit_logs_exists', to_regclass('public.pos_audit_logs') IS NOT NULL
UNION ALL
SELECT 'pos_settings_rls_enabled', (SELECT relrowsecurity FROM pg_class WHERE oid='public.pos_settings'::regclass)
UNION ALL
SELECT 'pos_links_rls_enabled', (SELECT relrowsecurity FROM pg_class WHERE oid='public.pos_sellable_inventory_links'::regclass)
UNION ALL
SELECT 'pos_audit_rls_enabled', (SELECT relrowsecurity FROM pg_class WHERE oid='public.pos_audit_logs'::regclass)
UNION ALL
SELECT 'pos_settings_no_anon_table_privs',
       NOT has_table_privilege('anon','public.pos_settings','SELECT')
       AND NOT has_table_privilege('anon','public.pos_settings','INSERT')
       AND NOT has_table_privilege('anon','public.pos_settings','UPDATE')
       AND NOT has_table_privilege('anon','public.pos_settings','DELETE')
UNION ALL
SELECT 'pos_links_no_anon_table_privs',
       NOT has_table_privilege('anon','public.pos_sellable_inventory_links','SELECT')
       AND NOT has_table_privilege('anon','public.pos_sellable_inventory_links','INSERT')
       AND NOT has_table_privilege('anon','public.pos_sellable_inventory_links','UPDATE')
       AND NOT has_table_privilege('anon','public.pos_sellable_inventory_links','DELETE')
UNION ALL
SELECT 'pos_audit_no_anon_table_privs',
       NOT has_table_privilege('anon','public.pos_audit_logs','SELECT')
       AND NOT has_table_privilege('anon','public.pos_audit_logs','INSERT')
       AND NOT has_table_privilege('anon','public.pos_audit_logs','UPDATE')
       AND NOT has_table_privilege('anon','public.pos_audit_logs','DELETE')
UNION ALL
SELECT 'pos_settings_auth_select_only',
       has_table_privilege('authenticated','public.pos_settings','SELECT')
       AND NOT has_table_privilege('authenticated','public.pos_settings','INSERT')
       AND NOT has_table_privilege('authenticated','public.pos_settings','UPDATE')
       AND NOT has_table_privilege('authenticated','public.pos_settings','DELETE')
UNION ALL
SELECT 'pos_links_auth_select_only',
       has_table_privilege('authenticated','public.pos_sellable_inventory_links','SELECT')
       AND NOT has_table_privilege('authenticated','public.pos_sellable_inventory_links','INSERT')
       AND NOT has_table_privilege('authenticated','public.pos_sellable_inventory_links','UPDATE')
       AND NOT has_table_privilege('authenticated','public.pos_sellable_inventory_links','DELETE')
UNION ALL
SELECT 'pos_audit_auth_select_only',
       has_table_privilege('authenticated','public.pos_audit_logs','SELECT')
       AND NOT has_table_privilege('authenticated','public.pos_audit_logs','INSERT')
       AND NOT has_table_privilege('authenticated','public.pos_audit_logs','UPDATE')
       AND NOT has_table_privilege('authenticated','public.pos_audit_logs','DELETE')
UNION ALL
SELECT 'pos_audit_service_role_select_insert_only',
       has_table_privilege('service_role','public.pos_audit_logs','SELECT')
       AND has_table_privilege('service_role','public.pos_audit_logs','INSERT')
       AND NOT has_table_privilege('service_role','public.pos_audit_logs','UPDATE')
       AND NOT has_table_privilege('service_role','public.pos_audit_logs','DELETE')
UNION ALL
SELECT 'pos_can_manage_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_can_manage' AND NOT anon_exec AND auth_exec AND svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_can_view_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_can_view' AND NOT anon_exec AND auth_exec AND svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_upsert_settings_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_upsert_settings' AND NOT anon_exec AND auth_exec AND svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_upsert_sellable_link_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_upsert_sellable_link' AND NOT anon_exec AND auth_exec AND svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_unlink_sellable_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_unlink_sellable' AND NOT anon_exec AND auth_exec AND svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_audit_write_no_client_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_audit_write' AND NOT anon_exec AND NOT auth_exec AND NOT svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_guard_trigger_no_client_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_sellable_link_guard' AND NOT anon_exec AND NOT auth_exec AND NOT svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_audit_immutable_trigger_no_client_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_audit_logs_immutable' AND NOT anon_exec AND NOT auth_exec AND NOT svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_audit_block_truncate_no_client_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_audit_logs_block_truncate' AND NOT anon_exec AND NOT auth_exec AND NOT svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_touch_updated_at_no_client_grants',
       EXISTS (SELECT 1 FROM fn_grants WHERE proname='pos_touch_updated_at' AND NOT anon_exec AND NOT auth_exec AND NOT svc_exec AND NOT public_exec)
UNION ALL
SELECT 'pos_settings_select_policy_exists',
       EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='pos_settings' AND policyname='pos_settings_select')
UNION ALL
SELECT 'pos_links_select_policy_exists',
       EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='pos_sellable_inventory_links' AND policyname='pos_links_select')
UNION ALL
SELECT 'pos_audit_select_policy_exists',
       EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='pos_audit_logs' AND policyname='pos_audit_select')
UNION ALL
SELECT 'pos_no_client_write_policies',
       NOT EXISTS (
         SELECT 1 FROM pg_policies
         WHERE schemaname='public'
           AND tablename IN ('pos_settings','pos_sellable_inventory_links','pos_audit_logs')
           AND cmd IN ('INSERT','UPDATE','DELETE','ALL')
       )
UNION ALL
SELECT 'pos_audit_append_only_trigger_exists',
       EXISTS (
         SELECT 1 FROM pg_trigger t
         JOIN pg_class c ON c.oid=t.tgrelid
         JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname='pos_audit_logs' AND t.tgname='trg_pos_audit_logs_immutable' AND NOT t.tgisinternal
       )
UNION ALL
SELECT 'pos_audit_block_truncate_trigger_exists',
       EXISTS (
         SELECT 1 FROM pg_trigger t
         JOIN pg_class c ON c.oid=t.tgrelid
         JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname='pos_audit_logs' AND t.tgname='trg_pos_audit_logs_block_truncate' AND NOT t.tgisinternal
       )
UNION ALL
SELECT 'pos_sellable_link_guard_trigger_exists',
       EXISTS (
         SELECT 1 FROM pg_trigger t
         JOIN pg_class c ON c.oid=t.tgrelid
         JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relname='pos_sellable_inventory_links' AND t.tgname='trg_pos_sellable_links_guard' AND NOT t.tgisinternal
       );
