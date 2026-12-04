-- migration_302_pos_register_shift_functions_verification.sql (read-only)
-- One result set. Every row must show ok = true.
WITH fn AS (
  SELECT p.oid,
         p.proname,
         pg_get_function_identity_arguments(p.oid) AS args,
         p.prosecdef,
         pg_get_userbyid(p.proowner) AS owner_name,
         array_to_string(p.proconfig, ',') AS config,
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
    AND p.proname IN ('pos_create_register', 'pos_open_shift', 'pos_close_shift')
)
SELECT 'three_functions_exist' AS check_name,
       (SELECT count(*) FROM fn) = 3 AS ok
UNION ALL
SELECT 'no_overloads',
       (SELECT count(DISTINCT proname) FROM fn) = (SELECT count(*) FROM fn)
UNION ALL
SELECT 'create_register_signature',
       EXISTS (SELECT 1 FROM fn WHERE proname = 'pos_create_register'
                 AND args = 'p_business_id uuid, p_branch_id uuid, p_default_location_id uuid, p_code text, p_name text')
UNION ALL
SELECT 'open_shift_signature',
       EXISTS (SELECT 1 FROM fn WHERE proname = 'pos_open_shift'
                 AND args = 'p_business_id uuid, p_register_id uuid, p_opening_float_minor text, p_idempotency_key text')
UNION ALL
SELECT 'close_shift_signature',
       EXISTS (SELECT 1 FROM fn WHERE proname = 'pos_close_shift'
                 AND args = 'p_business_id uuid, p_shift_id uuid, p_counted_cash_minor text, p_difference_reason text, p_idempotency_key text')
UNION ALL
SELECT 'all_security_definer',
       (SELECT bool_and(prosecdef) FROM fn)
UNION ALL
SELECT 'all_owned_by_postgres',
       (SELECT bool_and(owner_name = 'postgres') FROM fn)
UNION ALL
SELECT 'all_pin_search_path',
       (SELECT bool_and(config LIKE '%search_path=%pg_catalog%pg_temp%') FROM fn)
UNION ALL
SELECT 'authenticated_can_execute',
       (SELECT bool_and(auth_exec) FROM fn)
UNION ALL
SELECT 'anon_service_role_and_public_cannot_execute',
       (SELECT bool_and(NOT anon_exec AND NOT svc_exec AND NOT public_exec) FROM fn)
UNION ALL
SELECT 'one_open_shift_index_still_present',
       EXISTS (SELECT 1 FROM pg_indexes
                WHERE schemaname = 'public' AND tablename = 'pos_shifts'
                  AND indexname = 'pos_shifts_one_open_per_register'
                  AND indexdef LIKE '%UNIQUE%' AND indexdef LIKE '%WHERE%')
ORDER BY ok, check_name;
