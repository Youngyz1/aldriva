-- migration_303_pos_create_sale_verify.sql (DRAFT)
-- READ-ONLY. Run in the staging SQL Editor after applying 303. Writes nothing.
-- Expected: every row ok = true, and the last row reads 19/19.
WITH f AS (
  SELECT p.* FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.pos_create_sale(uuid,uuid,text,jsonb,jsonb)')
),
e AS (
  SELECT p.* FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.pos_currency_exponent(text)')
),
checks(n, name, ok) AS (
  SELECT 1, 'pos_create_sale exists, exactly one overload',
    coalesce((SELECT count(*) = 1 FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
               WHERE s.nspname = 'public' AND p.proname = 'pos_create_sale')
             AND EXISTS (SELECT 1 FROM f), false)
  UNION ALL
  SELECT 2, 'pos_currency_exponent exists, exactly one overload',
    coalesce((SELECT count(*) = 1 FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
               WHERE s.nspname = 'public' AND p.proname = 'pos_currency_exponent')
             AND EXISTS (SELECT 1 FROM e), false)
  UNION ALL
  SELECT 3, 'pos_create_sale argument names',
    coalesce((SELECT f.proargnames = ARRAY['p_business_id','p_shift_id','p_idempotency_key','p_lines','p_payment']::text[] FROM f), false)
  UNION ALL
  SELECT 4, 'pos_create_sale returns jsonb',
    coalesce((SELECT f.prorettype = 'jsonb'::regtype FROM f), false)
  UNION ALL
  SELECT 5, 'pos_create_sale is plpgsql',
    coalesce((SELECT l.lanname = 'plpgsql' FROM f JOIN pg_language l ON l.oid = f.prolang), false)
  UNION ALL
  SELECT 6, 'pos_create_sale is SECURITY DEFINER',
    coalesce((SELECT f.prosecdef FROM f), false)
  UNION ALL
  SELECT 7, 'pos_currency_exponent is IMMUTABLE and not SECURITY DEFINER',
    coalesce((SELECT e.provolatile = 'i' AND NOT e.prosecdef FROM e), false)
  UNION ALL
  SELECT 8, 'pos_create_sale owner is postgres',
    coalesce((SELECT pg_get_userbyid(f.proowner) = 'postgres' FROM f), false)
  UNION ALL
  SELECT 9, 'pos_currency_exponent owner is postgres',
    coalesce((SELECT pg_get_userbyid(e.proowner) = 'postgres' FROM e), false)
  UNION ALL
  SELECT 10, 'pos_create_sale search_path is pg_catalog, public, pg_temp',
    coalesce((SELECT f.proconfig::text LIKE '%search_path=pg_catalog, public, pg_temp%' FROM f), false)
  UNION ALL
  SELECT 11, 'pos_currency_exponent search_path is pg_catalog, public, pg_temp',
    coalesce((SELECT e.proconfig::text LIKE '%search_path=pg_catalog, public, pg_temp%' FROM e), false)
  UNION ALL
  SELECT 12, 'pos_create_sale: authenticated can execute',
    coalesce((SELECT has_function_privilege('authenticated', f.oid, 'EXECUTE') FROM f), false)
  UNION ALL
  SELECT 13, 'pos_create_sale: anon cannot execute',
    coalesce((SELECT NOT has_function_privilege('anon', f.oid, 'EXECUTE') FROM f), false)
  UNION ALL
  SELECT 14, 'pos_create_sale: service_role cannot execute',
    coalesce((SELECT NOT has_function_privilege('service_role', f.oid, 'EXECUTE') FROM f), false)
  UNION ALL
  SELECT 15, 'pos_create_sale: no PUBLIC grant',
    coalesce((SELECT f.proacl IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM aclexplode(f.proacl) a WHERE a.grantee = 0) FROM f), false)
  UNION ALL
  SELECT 16, 'pos_create_sale: only postgres and authenticated hold privileges',
    coalesce((SELECT f.proacl IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM aclexplode(f.proacl) a
                                      WHERE a.grantee NOT IN (SELECT r.oid FROM pg_roles r
                                                               WHERE r.rolname IN ('postgres','authenticated'))) FROM f), false)
  UNION ALL
  SELECT 17, 'pos_currency_exponent: anon, authenticated, service_role cannot execute',
    coalesce((SELECT NOT has_function_privilege('anon', e.oid, 'EXECUTE')
                     AND NOT has_function_privilege('authenticated', e.oid, 'EXECUTE')
                     AND NOT has_function_privilege('service_role', e.oid, 'EXECUTE') FROM e), false)
  UNION ALL
  SELECT 18, 'pos_currency_exponent: no PUBLIC grant, only postgres holds privileges',
    coalesce((SELECT e.proacl IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM aclexplode(e.proacl) a
                                      WHERE a.grantee NOT IN (SELECT r.oid FROM pg_roles r
                                                               WHERE r.rolname = 'postgres')) FROM e), false)
  UNION ALL
  SELECT 19, 'pos_currency_exponent values: XOF 0, JPY 0, KWD 3, USD 2, usd 2, XX null, US1 null',
    coalesce((SELECT public.pos_currency_exponent('XOF') = 0
                     AND public.pos_currency_exponent('JPY') = 0
                     AND public.pos_currency_exponent('KWD') = 3
                     AND public.pos_currency_exponent('USD') = 2
                     AND public.pos_currency_exponent('usd') = 2
                     AND public.pos_currency_exponent('XX') IS NULL
                     AND public.pos_currency_exponent('US1') IS NULL
                FROM e), false)
)
SELECT n, name, ok::text AS ok FROM checks
UNION ALL
SELECT 99, 'ALL CHECKS TRUE', (count(*) FILTER (WHERE ok))::text || '/' || count(*)::text FROM checks
ORDER BY n;
