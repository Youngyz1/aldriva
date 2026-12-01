-- migration_274_ai_kill_switch_and_rate_limits_verification.sql
--
-- Read-only, single-statement verification for migration_274. WRITTEN BUT
-- NOT RUN against any environment -- no database tool was used.
--
-- Deliberately does NOT call check_ai_dual_rate_limit or check_rate_limit
-- (would consume real quota against whatever bucket key it used) -- every
-- check here reads catalog metadata only (pg_catalog / information_schema),
-- never the limiter itself.
--
-- One result set: (check_name, expected, actual, ok). A catalog object that
-- does not exist at all renders its own row's `actual` as 'MISSING' and
-- `ok` as false, rather than the query erroring out -- every sub-select
-- below is built from LEFT-joinable aggregates/EXISTS checks, never a bare
-- scalar subquery that could return zero rows. Every "none"/"0"-style check
-- (no policies, no PUBLIC/anon/authenticated grant) is additionally gated on
-- the underlying table/function actually existing -- a missing object has
-- zero ACL rows to find, which would otherwise make a "0 grants" check look
-- like a pass by vacuous truth. That is treated as ok = false here, not ok.
--
-- ACL checks use coalesce(<objacl>, acldefault(<kind>, <owner>)) specifically
-- because a NULL ACL column means "no explicit GRANT/REVOKE has ever run,"
-- which is NOT "nobody has access" -- it means the IMPLICIT default ACL
-- applies, which (for a function) grants EXECUTE to PUBLIC unless something
-- has explicitly revoked it. This is the exact gap migration_276 exists to
-- close for four pre-existing functions (a live proacl audit found a
-- per-role REVOKE that never also revoked the standing PUBLIC entry) --
-- this verification checks the COALESCED, effective ACL so it cannot be
-- fooled by a NULL-vs-default distinction the same way.
--
-- Index-shape checks pattern-match against pg_get_indexdef()'s pretty-printed
-- output rather than a byte-exact string compare, since Postgres's own
-- formatting of an expression index / partial predicate can vary slightly
-- across minor versions; indisunique itself IS checked as an exact boolean.

WITH
tbl AS (
  SELECT c.oid, c.relowner, c.relrowsecurity, c.relacl
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'ai_kill_switches' AND c.relkind = 'r'
),
tbl_exists AS (SELECT EXISTS (SELECT 1 FROM tbl) AS v),
fn AS (
  SELECT p.oid, p.proowner, p.prosecdef, p.provolatile, p.proconfig, p.proacl, p.prorettype
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'check_ai_dual_rate_limit'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid)
      = 'p_user_bucket_key text, p_user_limit integer, p_user_window_seconds integer, p_org_bucket_key text, p_org_limit integer, p_org_window_seconds integer'
),
fn_exists AS (SELECT EXISTS (SELECT 1 FROM fn) AS v),
tbl_acl AS (
  SELECT a.*
  FROM tbl, LATERAL pg_catalog.aclexplode(coalesce(tbl.relacl, pg_catalog.acldefault('r', tbl.relowner))) a
),
fn_acl AS (
  SELECT a.*
  FROM fn, LATERAL pg_catalog.aclexplode(coalesce(fn.proacl, pg_catalog.acldefault('f', fn.proowner))) a
),
mode_values AS (
  SELECT array_agg(DISTINCT m[1] ORDER BY m[1]) AS vals
  FROM pg_catalog.pg_constraint con, tbl,
    LATERAL regexp_matches(pg_catalog.pg_get_constraintdef(con.oid), '''([a-z]+)''', 'g') AS m
  WHERE con.conrelid = tbl.oid AND con.contype = 'c' AND con.conname = 'ai_kill_switches_mode_check'
),
idx_organizer AS (
  SELECT i.indisunique, pg_catalog.pg_get_indexdef(i.indexrelid) AS def
  FROM pg_catalog.pg_index i
  JOIN tbl ON tbl.oid = i.indrelid
  JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
  WHERE ic.relname = 'ai_kill_switches_organizer_unique_idx'
),
idx_global AS (
  SELECT i.indisunique, pg_catalog.pg_get_indexdef(i.indexrelid) AS def
  FROM pg_catalog.pg_index i
  JOIN tbl ON tbl.oid = i.indrelid
  JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
  WHERE ic.relname = 'ai_kill_switches_global_unique_idx'
)
SELECT check_name, expected, actual, ok FROM (
  VALUES
    (
      'table_exists', 'true',
      (SELECT v::text FROM tbl_exists),
      (SELECT v FROM tbl_exists)
    ),
    (
      'column_id_uuid_not_null', 'uuid,NO',
      coalesce((SELECT data_type || ',' || is_nullable FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='id'), 'MISSING'),
      coalesce((SELECT data_type='uuid' AND is_nullable='NO' FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='id'), false)
    ),
    (
      'column_organizer_id_uuid_nullable', 'uuid,YES',
      coalesce((SELECT data_type || ',' || is_nullable FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='organizer_id'), 'MISSING'),
      coalesce((SELECT data_type='uuid' AND is_nullable='YES' FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='organizer_id'), false)
    ),
    (
      'column_mode_text_not_null', 'text,NO',
      coalesce((SELECT data_type || ',' || is_nullable FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='mode'), 'MISSING'),
      coalesce((SELECT data_type='text' AND is_nullable='NO' FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='mode'), false)
    ),
    (
      'column_created_at_timestamptz_not_null', 'timestamp with time zone,NO',
      coalesce((SELECT data_type || ',' || is_nullable FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='created_at'), 'MISSING'),
      coalesce((SELECT data_type='timestamp with time zone' AND is_nullable='NO' FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='created_at'), false)
    ),
    (
      'column_updated_at_timestamptz_not_null', 'timestamp with time zone,NO',
      coalesce((SELECT data_type || ',' || is_nullable FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='updated_at'), 'MISSING'),
      coalesce((SELECT data_type='timestamp with time zone' AND is_nullable='NO' FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_kill_switches' AND column_name='updated_at'), false)
    ),
    (
      'constraint_mode_check_allows_exactly_writes_and_all', '{all,writes}',
      coalesce((SELECT '{' || array_to_string(vals, ',') || '}' FROM mode_values), 'MISSING'),
      coalesce((SELECT vals = ARRAY['all','writes'] FROM mode_values), false)
    ),
    (
      'index_organizer_unique_partial_shape', 'unique, key (organizer_id), predicate organizer_id IS NOT NULL',
      coalesce((SELECT def FROM idx_organizer), 'MISSING'),
      coalesce((SELECT indisunique
        AND def ILIKE '%(organizer_id)%'
        AND def ILIKE '%WHERE%organizer_id IS NOT NULL%'
        FROM idx_organizer), false)
    ),
    (
      'index_global_unique_partial_shape', 'unique, constant key ((true)), predicate organizer_id IS NULL',
      coalesce((SELECT def FROM idx_global), 'MISSING'),
      coalesce((SELECT indisunique
        AND def ILIKE '%((true))%'
        AND def ILIKE '%WHERE%organizer_id IS NULL%'
        FROM idx_global), false)
    ),
    (
      'rls_enabled', 'true',
      coalesce((SELECT relrowsecurity::text FROM tbl), 'MISSING'),
      coalesce((SELECT relrowsecurity FROM tbl), false)
    ),
    (
      'no_policies_for_any_role', '0',
      coalesce((SELECT count(*)::text FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='ai_kill_switches'), 'MISSING'),
      (SELECT v FROM tbl_exists) AND (SELECT count(*) = 0 FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='ai_kill_switches')
    ),
    (
      'table_grant_public_none', '0',
      (SELECT count(*)::text FROM tbl_acl WHERE grantee = 0),
      (SELECT v FROM tbl_exists) AND (SELECT count(*) = 0 FROM tbl_acl WHERE grantee = 0)
    ),
    (
      'table_grant_anon_none', '0',
      (SELECT count(*)::text FROM tbl_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='anon')),
      (SELECT v FROM tbl_exists) AND (SELECT count(*) = 0 FROM tbl_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='anon'))
    ),
    (
      'table_grant_authenticated_none', '0',
      (SELECT count(*)::text FROM tbl_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated')),
      (SELECT v FROM tbl_exists) AND (SELECT count(*) = 0 FROM tbl_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated'))
    ),
    (
      'table_grant_service_role_exactly_select', 'select',
      coalesce((SELECT string_agg(DISTINCT lower(privilege_type), ',' ORDER BY lower(privilege_type)) FROM tbl_acl
        WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='service_role')), 'MISSING'),
      coalesce(
        (SELECT v FROM tbl_exists) AND
        (SELECT array_agg(DISTINCT privilege_type ORDER BY privilege_type) FROM tbl_acl
          WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='service_role')) = ARRAY['SELECT'],
        false
      )
    ),
    (
      'function_exists_with_signature', 'true',
      (SELECT v::text FROM fn_exists),
      (SELECT v FROM fn_exists)
    ),
    (
      'function_return_type_jsonb', 'jsonb',
      coalesce((SELECT pg_catalog.format_type(prorettype, null) FROM fn), 'MISSING'),
      coalesce((SELECT pg_catalog.format_type(prorettype, null) = 'jsonb' FROM fn), false)
    ),
    (
      'function_owner_matches_table_owner', 'true',
      coalesce((SELECT (fn.proowner = tbl.relowner)::text FROM fn, tbl), 'MISSING'),
      coalesce((SELECT fn.proowner = tbl.relowner FROM fn, tbl), false)
    ),
    (
      'function_security_definer', 'true',
      coalesce((SELECT prosecdef::text FROM fn), 'MISSING'),
      coalesce((SELECT prosecdef FROM fn), false)
    ),
    (
      'function_volatility_volatile', 'v',
      coalesce((SELECT provolatile::text FROM fn), 'MISSING'),
      coalesce((SELECT provolatile = 'v' FROM fn), false)
    ),
    (
      'function_search_path_empty', 'search_path=""',
      coalesce((SELECT (SELECT cfg FROM unnest(proconfig) cfg WHERE cfg LIKE 'search_path=%' LIMIT 1) FROM fn), 'MISSING'),
      coalesce((SELECT EXISTS (SELECT 1 FROM unnest(proconfig) cfg WHERE cfg = 'search_path=""') FROM fn), false)
    ),
    (
      'function_acl_public_no_execute', '0',
      (SELECT count(*)::text FROM fn_acl WHERE grantee = 0 AND privilege_type = 'EXECUTE'),
      (SELECT v FROM fn_exists) AND (SELECT count(*) = 0 FROM fn_acl WHERE grantee = 0 AND privilege_type = 'EXECUTE')
    ),
    (
      'function_acl_anon_no_execute', '0',
      (SELECT count(*)::text FROM fn_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='anon') AND privilege_type = 'EXECUTE'),
      (SELECT v FROM fn_exists) AND (SELECT count(*) = 0 FROM fn_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='anon') AND privilege_type = 'EXECUTE')
    ),
    (
      'function_acl_authenticated_no_execute', '0',
      (SELECT count(*)::text FROM fn_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated') AND privilege_type = 'EXECUTE'),
      (SELECT v FROM fn_exists) AND (SELECT count(*) = 0 FROM fn_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated') AND privilege_type = 'EXECUTE')
    ),
    (
      'function_acl_service_role_execute', 'true',
      (SELECT (count(*) > 0)::text FROM fn_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='service_role') AND privilege_type = 'EXECUTE'),
      (SELECT v FROM fn_exists) AND (SELECT count(*) > 0 FROM fn_acl WHERE grantee = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='service_role') AND privilege_type = 'EXECUTE')
    )
) AS checks (check_name, expected, actual, ok)
ORDER BY check_name;
