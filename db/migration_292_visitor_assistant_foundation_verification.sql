-- migration_292_visitor_assistant_foundation_verification.sql
--
-- Read-only, single-statement catalog verification for migration_292.
-- Checks RLS, table privileges including PUBLIC/anon/authenticated, and
-- effective function EXECUTE ACLs + search_path without modifying any data.

WITH
tables_expected(table_name) AS (
  VALUES
    ('visitor_guides'),
    ('visitor_assistant_sessions'),
    ('visitor_assistant_daily_usage')
),
tbl AS (
  SELECT te.table_name, c.oid, c.relowner, c.relrowsecurity, c.relacl
  FROM tables_expected te
  LEFT JOIN pg_catalog.pg_class c
    ON c.relname = te.table_name AND c.relkind = 'r'
  LEFT JOIN pg_catalog.pg_namespace n
    ON n.oid = c.relnamespace AND n.nspname = 'public'
),
tbl_acl AS (
  SELECT
    t.table_name,
    CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END AS grantee_name,
    a.privilege_type
  FROM tbl t
  CROSS JOIN LATERAL pg_catalog.aclexplode(
    coalesce(t.relacl, pg_catalog.acldefault('r', t.relowner))
  ) a
  WHERE t.oid IS NOT NULL
),
funcs_expected(func_name, identity_args) AS (
  VALUES
    ('consume_visitor_session_turn', 'p_session_hash text, p_max_messages integer, p_ttl_seconds integer'),
    ('reserve_visitor_model_call', 'p_daily_cap integer')
),
fn AS (
  SELECT fe.func_name, p.oid, p.proowner, p.prosecdef, p.proconfig, p.proacl
  FROM funcs_expected fe
  LEFT JOIN pg_catalog.pg_proc p
    ON p.proname = fe.func_name
   AND pg_catalog.pg_get_function_identity_arguments(p.oid) = fe.identity_args
  LEFT JOIN pg_catalog.pg_namespace n
    ON n.oid = p.pronamespace AND n.nspname = 'public'
),
fn_acl AS (
  SELECT
    f.func_name,
    CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END AS grantee_name,
    a.privilege_type
  FROM fn f
  CROSS JOIN LATERAL pg_catalog.aclexplode(
    coalesce(f.proacl, pg_catalog.acldefault('f', f.proowner))
  ) a
  WHERE f.oid IS NOT NULL
)
SELECT
  t.table_name || '.rls_enabled' AS check_name,
  'true' AS expected,
  coalesce(t.relrowsecurity::text, 'MISSING') AS actual,
  (t.oid IS NOT NULL AND t.relrowsecurity IS TRUE) AS ok
FROM tbl t

UNION ALL

SELECT
  t.table_name || '.no_public_anon_auth_privileges' AS check_name,
  '0' AS expected,
  CASE WHEN t.oid IS NULL THEN 'MISSING'
       ELSE (SELECT count(*)::text FROM tbl_acl ta WHERE ta.table_name = t.table_name AND ta.grantee_name IN ('PUBLIC', 'anon', 'authenticated'))
  END AS actual,
  (t.oid IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM tbl_acl ta WHERE ta.table_name = t.table_name AND ta.grantee_name IN ('PUBLIC', 'anon', 'authenticated')
  )) AS ok
FROM tbl t

UNION ALL

SELECT
  f.func_name || '.security_definer_fixed_search_path' AS check_name,
  'true' AS expected,
  CASE WHEN f.oid IS NULL THEN 'MISSING'
       ELSE (f.prosecdef AND 'search_path=""' = ANY(coalesce(f.proconfig, '{}')))::text
  END AS actual,
  (f.oid IS NOT NULL AND f.prosecdef AND 'search_path=""' = ANY(coalesce(f.proconfig, '{}'))) AS ok
FROM fn f

UNION ALL

SELECT
  f.func_name || '.execute_service_role_only' AS check_name,
  'service_role_only' AS expected,
  CASE WHEN f.oid IS NULL THEN 'MISSING'
       ELSE coalesce((
         SELECT string_agg(fa.grantee_name, ',' ORDER BY fa.grantee_name)
         FROM fn_acl fa
         WHERE fa.func_name = f.func_name AND fa.privilege_type = 'EXECUTE'
       ), 'NONE')
  END AS actual,
  (f.oid IS NOT NULL
   AND EXISTS (SELECT 1 FROM fn_acl fa WHERE fa.func_name = f.func_name AND fa.privilege_type = 'EXECUTE' AND fa.grantee_name = 'service_role')
   AND NOT EXISTS (SELECT 1 FROM fn_acl fa WHERE fa.func_name = f.func_name AND fa.privilege_type = 'EXECUTE' AND fa.grantee_name IN ('PUBLIC', 'anon', 'authenticated'))
  ) AS ok
FROM fn f

UNION ALL

SELECT
  'platform_settings.visitor_assistant_enabled_off' AS check_name,
  'false' AS expected,
  coalesce((SELECT value FROM public.platform_settings WHERE key = 'visitor_assistant_enabled'), 'MISSING') AS actual,
  ((SELECT value FROM public.platform_settings WHERE key = 'visitor_assistant_enabled') = 'false') AS ok;
