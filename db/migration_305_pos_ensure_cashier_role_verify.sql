-- migration_305_pos_ensure_cashier_role_verify.sql
-- READ-ONLY verification for migration 305. Expect every row true and the last row 14/14.
WITH f AS (
  SELECT p.oid, p.prosecdef, p.proowner, p.proacl, p.prolang, p.prorettype, p.proconfig, p.proargnames
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'pos_ensure_cashier_role'
), checks(n, name, ok) AS (
  SELECT 1,  'pos_ensure_cashier_role exists, exactly one overload', (SELECT count(*) FROM f) = 1
  UNION ALL SELECT 2,  'argument names', (SELECT bool_and(proargnames = ARRAY['p_business_id']::text[]) FROM f)
  UNION ALL SELECT 3,  'returns jsonb', (SELECT bool_and(prorettype = 'jsonb'::regtype) FROM f)
  UNION ALL SELECT 4,  'is plpgsql', (SELECT bool_and(prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')) FROM f)
  UNION ALL SELECT 5,  'is SECURITY DEFINER', (SELECT bool_and(prosecdef) FROM f)
  UNION ALL SELECT 6,  'owner is postgres', (SELECT bool_and(proowner = (SELECT oid FROM pg_roles WHERE rolname = 'postgres')) FROM f)
  UNION ALL SELECT 7,  'search_path is pg_catalog, public, pg_temp',
         (SELECT bool_and(proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp']) FROM f)
  UNION ALL SELECT 8,  'authenticated can execute', (SELECT bool_and(has_function_privilege('authenticated', oid, 'EXECUTE')) FROM f)
  UNION ALL SELECT 9,  'anon cannot execute', (SELECT bool_and(NOT has_function_privilege('anon', oid, 'EXECUTE')) FROM f)
  UNION ALL SELECT 10, 'service_role cannot execute', (SELECT bool_and(NOT has_function_privilege('service_role', oid, 'EXECUTE')) FROM f)
  UNION ALL SELECT 11, 'no PUBLIC grant',
         (SELECT bool_and(proacl IS NOT NULL AND NOT EXISTS (SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee = 0)) FROM f)
  UNION ALL SELECT 12, 'only postgres and authenticated hold privileges',
         (SELECT bool_and(proacl IS NOT NULL AND NOT EXISTS (
                   SELECT 1 FROM aclexplode(proacl) a
                    WHERE a.grantee NOT IN ((SELECT oid FROM pg_roles WHERE rolname = 'postgres'),
                                            (SELECT oid FROM pg_roles WHERE rolname = 'authenticated')))) FROM f)
  UNION ALL SELECT 13, 'the five cashier keys exist and are active',
         (SELECT count(*) FROM public.staff_permissions
           WHERE key IN ('pos.view','pos.sell','pos.shift.open','pos.shift.close','pos.sales.view_own') AND is_active) = 5
  UNION ALL SELECT 14, 'no business-level Cashier role holds a key outside the five',
         NOT EXISTS (SELECT 1 FROM public.staff_roles r
                       JOIN public.staff_role_permissions srp ON srp.role_id = r.id
                       JOIN public.staff_permissions sp ON sp.id = srp.permission_id
                      WHERE r.business_id IS NOT NULL AND r.name = 'Cashier'
                        AND sp.key NOT IN ('pos.view','pos.sell','pos.shift.open','pos.shift.close','pos.sales.view_own'))
)
SELECT n, name, coalesce(ok, false)::text AS ok FROM checks
UNION ALL
SELECT 99, 'ALL CHECKS TRUE', (count(*) FILTER (WHERE coalesce(ok, false)))::text || '/' || count(*)::text FROM checks
ORDER BY n;
