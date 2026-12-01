-- db/tests/migration_287_proof.sql
-- DRAFT ONLY. Placeholder IDs only. DO NOT APPLY WITHOUT FILLING PLACEHOLDERS.
--
-- Migration 287 proof (281-style): POS permission catalogue keys and built-in role grants.
-- Prerequisites: migrations 281 and 287 applied. Run as postgres/superuser in SQL editor.
-- Expected: ends with intentional exception "PROOF 287: N of N passed (everything rolled back)".
-- Everything (helper functions, test rows/fixtures created by setup) is rolled back.

DO $proof$
DECLARE
  -- FILL IN: real IDs from staging/dev (see migration_281_proof_local.sql for examples)
  v_biz uuid := '00000000-0000-0000-0000-000000000001'::uuid; -- :BUSINESS_ID
  v_owner uuid := '00000000-0000-0000-0000-000000000002'::uuid; -- :OWNER_USER_ID
  v_manager uuid := '00000000-0000-0000-0000-000000000003'::uuid; -- :MANAGER_USER_ID
  v_viewer uuid := '00000000-0000-0000-0000-000000000004'::uuid; -- :VIEWER_USER_ID
  v_branch uuid := NULL; -- :BRANCH_ID or NULL

  v_pass int;
  v_total int;
  v_txt text;
  v_count bigint;
BEGIN
  CREATE TEMP TABLE _proof (n numeric, name text, ok boolean, detail text) ON COMMIT DROP;

  -- 281-style helpers
  EXECUTE $f$
  CREATE FUNCTION public.zz_try(p_uid uuid, p_role text, p_sql text) RETURNS text
  LANGUAGE plpgsql AS $b$
  DECLARE v_hint text; v_out text := 'OK';
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true);
    PERFORM set_config('request.jwt.claim.role', p_role, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    BEGIN
      EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
      v_out := SQLSTATE || ':' || COALESCE(NULLIF(v_hint, ''), SQLERRM);
    END;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claim.role', '', true);
    RETURN v_out;
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_expect(p_n numeric, p_name text, p_uid uuid, p_role text, p_sql text, p_expect text) RETURNS void
  LANGUAGE plpgsql AS $b$
  DECLARE r text;
  BEGIN
    r := public.zz_try(p_uid, p_role, p_sql);
    INSERT INTO _proof VALUES (p_n, p_name, r LIKE p_expect || '%', r);
  END $b$
  $f$;

  -- ===== SETUP (read-only checks; no data fixtures required) =====
  -- This proof asserts catalogue/grant state created by migration 287.

  -- ===== ASSERTIONS =====
  INSERT INTO _proof VALUES (0, '4 platform roles exactly once (243 pattern)',
    (SELECT count(*) FROM public.staff_roles WHERE role_scope='platform' AND is_active AND platform_role='owner') = 1
    AND (SELECT count(*) FROM public.staff_roles WHERE role_scope='platform' AND is_active AND platform_role='admin') = 1
    AND (SELECT count(*) FROM public.staff_roles WHERE role_scope='platform' AND is_active AND platform_role='manager') = 1
    AND (SELECT count(*) FROM public.staff_roles WHERE role_scope='platform' AND is_active AND platform_role='viewer') = 1,
    '');

  SELECT count(*) INTO v_count FROM public.staff_permissions WHERE key LIKE 'pos.%';
  INSERT INTO _proof VALUES (1, 'exactly 15 pos.* keys total', v_count = 15, 'count=' || v_count);

  SELECT count(*) INTO v_count FROM public.staff_permissions WHERE key IN (
    'pos.view','pos.sell','pos.custom_item','pos.discount.override','pos.price.override',
    'pos.refund','pos.void','pos.shift.open','pos.shift.close','pos.shift.manage',
    'pos.sales.view_own','pos.sales.view_all','pos.reports.view','pos.settings.manage','pos.sync.review'
  );
  INSERT INTO _proof VALUES (2, 'all 15 expected pos keys present', v_count = 15, 'count=' || v_count);

  INSERT INTO _proof VALUES (3, 'all pos.* keys have domain pos',
    NOT EXISTS (SELECT 1 FROM public.staff_permissions WHERE key LIKE 'pos.%' AND domain IS DISTINCT FROM 'pos'),
    '');

  INSERT INTO _proof VALUES (4, 'domain CHECK includes pos/supply/loyalty (281 preserved)',
    EXISTS (
      SELECT 1 FROM pg_constraint c
      WHERE c.conrelid='public.staff_permissions'::regclass
        AND c.conname='staff_permissions_domain_check'
        AND pg_get_constraintdef(c.oid) LIKE '%''pos''%'
        AND pg_get_constraintdef(c.oid) LIKE '%''supply''%'
        AND pg_get_constraintdef(c.oid) LIKE '%''loyalty''%'
    ), '');

  SELECT count(DISTINCT sp.key) INTO v_count
    FROM public.staff_roles r
    JOIN public.staff_role_permissions srp ON srp.role_id=r.id
    JOIN public.staff_permissions sp ON sp.id=srp.permission_id
   WHERE r.role_scope='platform' AND r.platform_role='owner' AND sp.key LIKE 'pos.%';
  INSERT INTO _proof VALUES (5, 'owner platform role has 15 pos keys', v_count = 15, 'count=' || v_count);

  SELECT count(DISTINCT sp.key) INTO v_count
    FROM public.staff_roles r
    JOIN public.staff_role_permissions srp ON srp.role_id=r.id
    JOIN public.staff_permissions sp ON sp.id=srp.permission_id
   WHERE r.role_scope='platform' AND r.platform_role='admin' AND sp.key LIKE 'pos.%';
  INSERT INTO _proof VALUES (6, 'admin platform role has 15 pos keys', v_count = 15, 'count=' || v_count);

  SELECT count(DISTINCT sp.key) INTO v_count
    FROM public.staff_roles r
    JOIN public.staff_role_permissions srp ON srp.role_id=r.id
    JOIN public.staff_permissions sp ON sp.id=srp.permission_id
   WHERE r.role_scope='platform' AND r.platform_role='manager' AND sp.key LIKE 'pos.%';
  INSERT INTO _proof VALUES (7, 'manager platform role has 15 pos keys', v_count = 15, 'count=' || v_count);

  SELECT count(*) INTO v_count
    FROM public.staff_roles r
    JOIN public.staff_role_permissions srp ON srp.role_id=r.id
    JOIN public.staff_permissions sp ON sp.id=srp.permission_id
   WHERE r.role_scope='platform' AND r.platform_role='viewer' AND sp.key LIKE 'pos.%';
  INSERT INTO _proof VALUES (8, 'viewer platform role has 0 pos keys', v_count = 0, 'count=' || v_count);

  INSERT INTO _proof VALUES (9, 'no entity_role_permission_defaults pos.* keys',
    NOT EXISTS (
      SELECT 1 FROM public.entity_role_permission_defaults d
      CROSS JOIN LATERAL unnest(COALESCE(d.permission_keys, ARRAY[]::text[])) AS k(permission_key)
      WHERE k.permission_key LIKE 'pos.%'
    ), '');

  -- Deterministic grant checks (no staff membership fixture required).
  -- staff_has_permission depends on staff membership wiring; the catalogue/grant
  -- assertions above (cases 5-8) are the authoritative proof for 287.
  INSERT INTO _proof VALUES (10, 'owner platform role grant includes pos.settings.manage',
    EXISTS (
      SELECT 1 FROM public.staff_roles r
      JOIN public.staff_role_permissions srp ON srp.role_id=r.id
      JOIN public.staff_permissions sp ON sp.id=srp.permission_id
      WHERE r.role_scope='platform' AND r.is_active AND r.platform_role='owner' AND sp.key='pos.settings.manage'
    ), '');
  INSERT INTO _proof VALUES (11, 'viewer platform role grant lacks pos.settings.manage',
    NOT EXISTS (
      SELECT 1 FROM public.staff_roles r
      JOIN public.staff_role_permissions srp ON srp.role_id=r.id
      JOIN public.staff_permissions sp ON sp.id=srp.permission_id
      WHERE r.role_scope='platform' AND r.is_active AND r.platform_role='viewer' AND sp.key='pos.settings.manage'
    ), '');

  SELECT count(*) FILTER (WHERE ok), count(*) INTO v_pass, v_total FROM _proof;
  SELECT string_agg(format('%s %s | %s | %s', CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END, lpad(n::text, 4), name, COALESCE(detail, '')), E'\n' ORDER BY n)
    INTO v_txt FROM _proof;
  RAISE EXCEPTION 'PROOF 287: % of % passed (everything rolled back)%', v_pass, v_total, chr(10) || v_txt;
END
$proof$;
