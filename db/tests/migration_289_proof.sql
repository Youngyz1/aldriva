-- db/tests/migration_289_proof.sql
-- DRAFT ONLY. Self-contained staging proof for migration 289, revision 2 (29 Nov 2026).
-- Targets 289 as applied: 4 tables, 7 functions, key pos.import.manage. The commit RPC (290)
-- does not exist yet; the commit-path proof is repeated against 290 later.
-- FILL IN: real staging IDs for v_biz, v_owner, v_manager, v_viewer (the same four IDs as
-- migration_288_proof.sql). The real-ID copy lives outside the repo:
-- C:\Users\Youngyz\pos-local\migration_289_proof_local.sql
-- Everything else is CREATED in setup and rolled back. Nothing real is deleted or changed.
-- Run as postgres in the SQL Editor AFTER forward 289 and verification. Expected: ends with the
-- intentional exception "PROOF 289: N of N passed (everything rolled back)" plus a PASS/FAIL list.
-- Case numbers are assigned automatically in the order the cases run.

DO $proof$
DECLARE
  -- FILL IN: real staging IDs (see migration_288_proof_local.sql)
  v_biz uuid := '00000000-0000-0000-0000-00000000b001'::uuid; -- :BIZ_ID
  v_owner uuid := '00000000-0000-0000-0000-00000000c001'::uuid; -- :OWNER_USER_ID
  v_manager uuid := '00000000-0000-0000-0000-00000000c002'::uuid; -- :MANAGER_USER_ID
  v_viewer uuid := '00000000-0000-0000-0000-00000000c003'::uuid; -- :VIEWER_USER_ID

  u_a uuid; u_imp uuid; u_inv uuid; u_all uuid; u_none uuid;
  v_pool uuid[];
  v_inv_key text;
  v_cur text;
  v_biz2 uuid;
  v_br_a uuid; v_br_b uuid; v_br2 uuid;
  v_la uuid; v_lb uuid; v_l0 uuid; v_lmv uuid; v_larch uuid; v_lgone uuid; v_l2 uuid;
  v_ba uuid; v_bb uuid; v_b0 uuid; v_b2 uuid; v_bc uuid; v_bmv uuid; v_barch uuid; v_bgone uuid;
  v_bfp uuid; v_bx uuid; v_blim uuid; v_brows uuid; v_bcm uuid; v_bcd uuid; v_bfl uuid;
  v_row2 uuid;
  v_ids text;
  v_t text; v_c bigint; v_c2 bigint; v_a1 bigint; v_a2 bigint;
  v_big text;
  v_pass int; v_total int; v_txt text;
  v_rows3 text := '[{"row_number":1,"raw":{"sku":"A1"},"normalized":{"sku":"A1"},"status":"valid","match_kind":"none"},{"row_number":2,"raw":{"sku":"A2"},"normalized":{"sku":"A2"},"status":"warning","match_kind":"sku"},{"row_number":3,"raw":{"sku":"A3"},"normalized":{},"status":"error","match_kind":"none"}]';
  v_errs2 text := '[{"row_number":2,"severity":"warning","field":"price","code":"price_rounded","message":"proof warning"},{"row_number":3,"severity":"error","field":"sku","code":"sku_missing","message":"proof error"}]';
BEGIN
  IF to_regclass('public.pos_import_committed_files') IS NULL
     OR to_regprocedure('public.pos_import_create_batch(uuid,uuid,uuid,text,text,integer,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'PROOF 289 SETUP ABORT: migration 289 (revision 2) is not applied on this database';
  END IF;

  CREATE TEMP TABLE _proof (n numeric, name text, ok boolean, detail text) ON COMMIT DROP;

  -- ===== Helpers (rolled back with everything else) =====
  EXECUTE $f$
  CREATE FUNCTION public.zz_try(p_uid uuid, p_role text, p_sql text) RETURNS text
  LANGUAGE plpgsql AS $b$
  DECLARE v_hint text; v_out text := 'OK';
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid::text,''), true);
    PERFORM set_config('request.jwt.claim.role', p_role, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    BEGIN
      EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
      v_out := SQLSTATE || ':' || COALESCE(NULLIF(v_hint,''), SQLERRM);
    END;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims','',true);
    PERFORM set_config('request.jwt.claim.sub','',true);
    PERFORM set_config('request.jwt.claim.role','',true);
    RETURN v_out;
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_val(p_uid uuid, p_role text, p_sql text) RETURNS text
  LANGUAGE plpgsql AS $b$
  DECLARE v_hint text; v_out text;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid::text,''), true);
    PERFORM set_config('request.jwt.claim.role', p_role, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    BEGIN
      EXECUTE p_sql INTO v_out;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
      v_out := 'ERR:' || SQLSTATE || ':' || COALESCE(NULLIF(v_hint,''), SQLERRM);
    END;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims','',true);
    PERFORM set_config('request.jwt.claim.sub','',true);
    PERFORM set_config('request.jwt.claim.role','',true);
    RETURN v_out;
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_count(p_uid uuid, p_role text, p_sql text) RETURNS bigint
  LANGUAGE plpgsql AS $b$
  DECLARE v_out bigint;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid::text,''), true);
    PERFORM set_config('request.jwt.claim.role', p_role, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    BEGIN
      EXECUTE p_sql INTO v_out;
    EXCEPTION WHEN OTHERS THEN
      v_out := -1;
    END;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims','',true);
    PERFORM set_config('request.jwt.claim.sub','',true);
    PERFORM set_config('request.jwt.claim.role','',true);
    RETURN COALESCE(v_out, -1);
  END $b$
  $f$;

  -- Exact comparison of the first characters (LIKE would treat _ as a wildcard).
  EXECUTE $f$
  CREATE FUNCTION public.zz_expect(p_name text, p_uid uuid, p_role text, p_sql text, p_expect text) RETURNS void
  LANGUAGE plpgsql AS $b$
  DECLARE r text;
  BEGIN
    r := public.zz_try(p_uid, p_role, p_sql);
    INSERT INTO _proof VALUES ((SELECT count(*) + 1 FROM _proof), p_name, left(r, length(p_expect)) = p_expect, r);
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_check(p_name text, p_ok boolean, p_detail text) RETURNS void
  LANGUAGE plpgsql AS $b$
  BEGIN
    INSERT INTO _proof VALUES ((SELECT count(*) + 1 FROM _proof), p_name, COALESCE(p_ok, false), p_detail);
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_sha(p_tag text) RETURNS text
  LANGUAGE sql AS $b$
    SELECT encode(sha256(convert_to('zz289-' || p_tag, 'UTF8')), 'hex')
  $b$
  $f$;

  -- SQL-text builders for the RPCs (a NULL argument becomes SQL NULL)
  EXECUTE $f$
  CREATE FUNCTION public.zz_cbx(p_biz uuid, p_branch uuid, p_loc uuid, p_name text, p_sha text, p_size integer, p_opts text, p_ret text) RETURNS text
  LANGUAGE plpgsql AS $b$
  DECLARE v text := format('public.pos_import_create_batch(%L::uuid,%L::uuid,%L::uuid,%L::text,%L::text,%L::integer,%L::jsonb)', p_biz, p_branch, p_loc, p_name, p_sha, p_size, p_opts);
  BEGIN
    IF p_ret IS NULL THEN RETURN 'SELECT ' || v; END IF;
    RETURN format('SELECT (%s)->>%L', v, p_ret);
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_cb(p_biz uuid, p_branch uuid, p_loc uuid, p_sha text, p_opts text, p_ret text) RETURNS text
  LANGUAGE sql AS $b$
    SELECT public.zz_cbx(p_biz, p_branch, p_loc, 'zz.csv', p_sha, 1000, p_opts, p_ret)
  $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_st(p_batch uuid, p_rows text, p_errs text, p_ret text) RETURNS text
  LANGUAGE plpgsql AS $b$
  DECLARE v text := format('public.pos_import_stage_rows(%L::uuid,%L::jsonb,%L::jsonb)', p_batch, p_rows, p_errs);
  BEGIN
    IF p_ret IS NULL THEN RETURN 'SELECT ' || v; END IF;
    RETURN format('SELECT (%s)->>%L', v, p_ret);
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_ss(p_batch uuid, p_status text, p_summary text) RETURNS text
  LANGUAGE sql AS $b$
    SELECT format('SELECT public.pos_import_set_status(%L::uuid,%L::text,%L::jsonb)', p_batch, p_status, p_summary)
  $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_cn(p_batch uuid, p_ret text) RETURNS text
  LANGUAGE plpgsql AS $b$
  DECLARE v text := format('public.pos_import_cancel_batch(%L::uuid)', p_batch);
  BEGIN
    IF p_ret IS NULL THEN RETURN 'SELECT ' || v; END IF;
    RETURN format('SELECT (%s)->>%L', v, p_ret);
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_cl(p_batch uuid, p_ret text) RETURNS text
  LANGUAGE plpgsql AS $b$
  DECLARE v text := format('public.pos_import_cleanup_expired_batch(%L::uuid)', p_batch);
  BEGIN
    IF p_ret IS NULL THEN RETURN 'SELECT ' || v; END IF;
    RETURN format('SELECT (%s)->>%L', v, p_ret);
  END $b$
  $f$;

  -- Fixture builders (run as postgres; every guard trigger skips when auth.uid() IS NULL)
  EXECUTE $f$
  CREATE FUNCTION public.zz_mkb(p_uid uuid, p_biz uuid, p_loc uuid, p_tag text) RETURNS uuid
  LANGUAGE plpgsql AS $b$
  DECLARE v_t text;
  BEGIN
    v_t := public.zz_val(p_uid, 'authenticated', public.zz_cb(p_biz, NULL, p_loc, public.zz_sha(p_tag), NULL, 'batch_id'));
    IF v_t IS NULL OR v_t LIKE 'ERR:%' THEN
      RAISE EXCEPTION 'PROOF 289 SETUP ABORT [batch %]: %', p_tag, COALESCE(v_t, 'null');
    END IF;
    RETURN v_t::uuid;
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_mkbranch(p_biz uuid, p_label text) RETURNS uuid
  LANGUAGE plpgsql AS $b$
  DECLARE v_id uuid := gen_random_uuid(); v_n int;
  BEGIN
    INSERT INTO public.business_branches
    SELECT (jsonb_populate_record(NULL::public.business_branches,
             to_jsonb(b) || jsonb_build_object('id', v_id, 'business_id', p_biz, 'label', p_label,
                                               'code', NULL, 'is_main', false, 'status', 'active'))).*
      FROM public.business_branches b
     ORDER BY (b.business_id = p_biz) DESC
     LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN RAISE EXCEPTION 'zz_mkbranch: no business_branches row to clone'; END IF;
    RETURN v_id;
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_mkloc(p_biz uuid, p_branch uuid, p_name text, p_status text) RETURNS uuid
  LANGUAGE plpgsql AS $b$
  DECLARE v_id uuid := gen_random_uuid();
  BEGIN
    INSERT INTO public.inventory_locations (id, business_id, branch_id, name, status)
    VALUES (v_id, p_biz, p_branch, left(p_name || ' ' || left(v_id::text, 6), 100), p_status);
    RETURN v_id;
  END $b$
  $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_mkstaff(p_biz uuid, p_user uuid, p_branch uuid, p_all boolean, p_import boolean, p_inv boolean, p_inv_key text) RETURNS uuid
  LANGUAGE plpgsql AS $b$
  DECLARE v_role uuid := gen_random_uuid(); v_sm uuid := gen_random_uuid(); v_n int;
  BEGIN
    INSERT INTO public.staff_roles (id, business_id, name, description, role_scope, is_active)
    VALUES (v_role, p_biz, 'ZZ289 ' || left(v_role::text, 8), 'proof only', 'business', true);
    IF p_import THEN
      INSERT INTO public.staff_role_permissions (role_id, permission_id)
      SELECT v_role, sp.id FROM public.staff_permissions sp WHERE sp.key = 'pos.import.manage';
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN RAISE EXCEPTION 'zz_mkstaff: pos.import.manage rows=%', v_n; END IF;
    END IF;
    IF p_inv THEN
      INSERT INTO public.staff_role_permissions (role_id, permission_id)
      SELECT v_role, sp.id FROM public.staff_permissions sp WHERE sp.key = p_inv_key;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN RAISE EXCEPTION 'zz_mkstaff: inventory key rows=%', v_n; END IF;
    END IF;
    INSERT INTO public.staff_members (id, business_id, full_name, auth_user_id, branch_id, all_branches, status)
    VALUES (v_sm, p_biz, 'ZZ289 Proof Staff', p_user, p_branch, p_all, 'active');
    INSERT INTO public.staff_member_roles (staff_member_id, business_id, role_id, is_active)
    VALUES (v_sm, p_biz, v_role, true);
    RETURN v_sm;
  END $b$
  $f$;

  -- Direct batch insert (as postgres) for states the 289 RPCs cannot reach: committed, committing, failed
  EXECUTE $f$
  CREATE FUNCTION public.zz_mkbatch(p_biz uuid, p_branch uuid, p_loc uuid, p_sha text, p_status text, p_expires timestamptz, p_user uuid) RETURNS uuid
  LANGUAGE plpgsql AS $b$
  DECLARE v_id uuid := gen_random_uuid(); v_n int;
  BEGIN
    INSERT INTO public.pos_import_batches (id, business_id, branch_id, location_id, created_by, source_filename,
                                           file_sha256, file_size_bytes, currency, status, committed_at, expires_at, storage_path)
    SELECT v_id, p_biz, p_branch, p_loc, p_user, 'zz-direct.csv', p_sha, 100, s.currency, p_status,
           CASE WHEN p_status = 'committed' THEN now() ELSE NULL END,
           COALESCE(p_expires, now() + interval '30 days'),
           'pos-import/' || p_biz::text || '/' || v_id::text || '.csv'
      FROM public.pos_settings s WHERE s.business_id = p_biz;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN RAISE EXCEPTION 'zz_mkbatch: pos_settings missing for business %', p_biz; END IF;
    RETURN v_id;
  END $b$
  $f$;

  -- ===== SETUP =====
  v_inv_key := (regexp_match(pg_get_functiondef('public.inventory_can_manage(uuid,uuid)'::regprocedure),
                 'staff_has_permission\(\s*[A-Za-z0-9_.]+\s*,\s*''([a-z0-9_.]+)''', 'i'))[1];
  IF v_inv_key IS NULL OR NOT EXISTS (SELECT 1 FROM public.staff_permissions WHERE key = v_inv_key) THEN
    RAISE EXCEPTION 'PROOF 289 SETUP ABORT: could not find the permission key used by inventory_can_manage (found: %). Paste pg_get_functiondef of inventory_can_manage.', COALESCE(v_inv_key, 'none');
  END IF;

  -- Throwaway auth users (staging has too few ordinary users); rolled back with everything else.
  u_a := gen_random_uuid(); u_imp := gen_random_uuid(); u_inv := gen_random_uuid();
  u_all := gen_random_uuid(); u_none := gen_random_uuid();
  INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
  SELECT x, 'authenticated', 'authenticated', 'zz289-' || left(x::text, 8) || '@example.invalid', now(), now()
    FROM unnest(ARRAY[u_a, u_imp, u_inv, u_all, u_none]) AS x;

  SELECT s.currency INTO v_cur FROM public.pos_settings s WHERE s.business_id = v_biz;
  IF v_cur IS NULL THEN
    INSERT INTO public.pos_settings (business_id, currency) VALUES (v_biz, 'USD');
    v_cur := 'USD';
  END IF;

  BEGIN
    v_br_a := public.zz_mkbranch(v_biz, 'ZZ289 Branch A');
    v_br_b := public.zz_mkbranch(v_biz, 'ZZ289 Branch B');
    v_la := public.zz_mkloc(v_biz, v_br_a, 'ZZ289 Loc A', 'active');
    v_lb := public.zz_mkloc(v_biz, v_br_b, 'ZZ289 Loc B', 'active');
    v_l0 := public.zz_mkloc(v_biz, NULL, 'ZZ289 Loc None', 'active');
    v_lmv := public.zz_mkloc(v_biz, v_br_a, 'ZZ289 Loc Move', 'active');
    v_larch := public.zz_mkloc(v_biz, v_br_a, 'ZZ289 Loc Archive', 'active');
    v_lgone := public.zz_mkloc(v_biz, v_br_a, 'ZZ289 Loc Gone', 'active');

    v_biz2 := gen_random_uuid();
    INSERT INTO public.businesses
    SELECT (jsonb_populate_record(NULL::public.businesses,
             to_jsonb(b) || jsonb_build_object('id', v_biz2, 'organizer_id', NULL,
                                               'name', 'ZZ289 Biz2 ' || left(v_biz2::text, 8),
                                               'slug', 'zz289-biz2-' || left(v_biz2::text, 8)))).*
      FROM public.businesses b WHERE b.id = v_biz;
    v_br2 := public.zz_mkbranch(v_biz2, 'ZZ289 Branch 2');
    v_l2 := public.zz_mkloc(v_biz2, v_br2, 'ZZ289 Loc 2', 'active');

    PERFORM public.zz_mkstaff(v_biz,  u_a,   v_br_a, false, true,  true,  v_inv_key);
    PERFORM public.zz_mkstaff(v_biz,  u_imp, v_br_a, false, true,  false, v_inv_key);
    PERFORM public.zz_mkstaff(v_biz,  u_inv, v_br_a, false, false, true,  v_inv_key);
    PERFORM public.zz_mkstaff(v_biz,  u_all, NULL,   true,  true,  true,  v_inv_key);
    PERFORM public.zz_mkstaff(v_biz2, u_all, NULL,   true,  true,  true,  v_inv_key);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'PROOF 289 SETUP ABORT [fixtures]: %:%', SQLSTATE, SQLERRM;
  END;

  v_big := '{"k":"' || (SELECT string_agg(md5(g::text), '') FROM generate_series(1, 700) g) || '"}';

  -- ===== B. create_batch: permissions, branch rules, tenant isolation, input checks =====
  v_t := public.zz_val(u_a, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('A'), NULL, 'batch_id'));
  PERFORM public.zz_check('P1 user with both keys at the location branch creates a batch',
    v_t IS NOT NULL AND v_t NOT LIKE 'ERR:%', COALESCE(v_t, 'null'));
  IF v_t IS NULL OR v_t LIKE 'ERR:%' THEN
    RAISE EXCEPTION 'PROOF 289 ABORT after case 1 (later cases depend on it): %', COALESCE(v_t, 'null');
  END IF;
  v_ba := v_t::uuid;

  PERFORM public.zz_check('P1 batch row: creator, branch from the location, status, currency, path, hash',
    EXISTS (SELECT 1 FROM public.pos_import_batches b
             WHERE b.id = v_ba AND b.created_by = u_a AND b.business_id = v_biz AND b.branch_id = v_br_a
               AND b.location_id = v_la AND b.status = 'uploaded' AND b.currency = v_cur
               AND b.source_filename = 'zz.csv' AND b.file_sha256 = public.zz_sha('A')
               AND b.storage_path = 'pos-import/' || v_biz::text || '/' || v_ba::text || '.csv'),
    COALESCE((SELECT row_to_json(b)::text FROM public.pos_import_batches b WHERE b.id = v_ba), 'missing'));
  PERFORM public.zz_check('P1 expires_at is about 30 days out',
    EXISTS (SELECT 1 FROM public.pos_import_batches b WHERE b.id = v_ba
              AND b.expires_at BETWEEN now() + interval '29 days' AND now() + interval '31 days'),
    COALESCE((SELECT expires_at::text FROM public.pos_import_batches WHERE id = v_ba), 'missing'));
  PERFORM public.zz_check('P1 audit: exactly one batch_created row and its actor is the creating user',
    (SELECT count(*) FROM public.pos_audit_logs a WHERE a.business_id = v_biz AND a.event_type = 'pos_import_batch_created'
        AND a.details ->> 'batch_id' = v_ba::text) = 1
    AND (SELECT count(*) FROM public.pos_audit_logs a WHERE a.business_id = v_biz AND a.event_type = 'pos_import_batch_created'
        AND a.details ->> 'batch_id' = v_ba::text AND a.actor_user_id = u_a) = 1,
    'rows=' || (SELECT count(*) FROM public.pos_audit_logs a WHERE a.details ->> 'batch_id' = v_ba::text));

  PERFORM public.zz_expect('control: business-wide user with a matching branch passes', u_all, 'authenticated',
    public.zz_cb(v_biz, v_br_a, v_la, public.zz_sha('A2'), NULL, NULL), 'OK');
  PERFORM public.zz_expect('branch mismatch refused even for a business-wide user', u_all, 'authenticated',
    public.zz_cb(v_biz, v_br_b, v_la, public.zz_sha('A3'), NULL, NULL), '42501:pos_forbidden');

  v_b0 := public.zz_mkb(u_all, v_biz, v_l0, 'B0');
  v_bb := public.zz_mkb(u_all, v_biz, v_lb, 'BB');
  PERFORM public.zz_check('business-wide user creates at a no-branch location (batch has no branch)',
    EXISTS (SELECT 1 FROM public.pos_import_batches b WHERE b.id = v_b0 AND b.branch_id IS NULL AND b.location_id = v_l0)
    AND EXISTS (SELECT 1 FROM public.pos_import_batches b WHERE b.id = v_bb AND b.branch_id = v_br_b AND b.location_id = v_lb),
    'ok');

  -- P2: refusals
  v_c := (SELECT count(*) FROM public.pos_import_batches WHERE created_by = u_a);
  v_a1 := (SELECT count(*) FROM public.pos_audit_logs WHERE actor_user_id = u_a);
  PERFORM public.zz_expect('branch-A user refused at a branch-B location', u_a, 'authenticated',
    public.zz_cb(v_biz, NULL, v_lb, public.zz_sha('R1'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('branch-A user refused at a no-branch location (needs business-wide access)', u_a, 'authenticated',
    public.zz_cb(v_biz, NULL, v_l0, public.zz_sha('R2'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P2 import key without inventory permission refused', u_imp, 'authenticated',
    public.zz_cb(v_biz, NULL, v_la, public.zz_sha('R3'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P2 inventory permission without import key refused', u_inv, 'authenticated',
    public.zz_cb(v_biz, NULL, v_la, public.zz_sha('R4'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P2 user with no staff role refused', u_none, 'authenticated',
    public.zz_cb(v_biz, NULL, v_la, public.zz_sha('R5'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_check('P2 refused calls left zero batches and zero audit rows',
    (SELECT count(*) FROM public.pos_import_batches WHERE created_by IN (u_imp, u_inv, u_none)) = 0
    AND (SELECT count(*) FROM public.pos_audit_logs WHERE actor_user_id IN (u_imp, u_inv, u_none)) = 0
    AND (SELECT count(*) FROM public.pos_import_batches WHERE created_by = u_a) = v_c
    AND (SELECT count(*) FROM public.pos_audit_logs WHERE actor_user_id = u_a) = v_a1,
    'u_a batches=' || v_c || ' audit=' || v_a1);

  PERFORM public.zz_expect('anon cannot call create_batch', NULL, 'anon',
    public.zz_cb(v_biz, NULL, v_la, public.zz_sha('R6'), NULL, NULL),
    '42501:permission denied for function pos_import_create_batch');
  PERFORM public.zz_expect('NULL location refused', u_a, 'authenticated',
    public.zz_cb(v_biz, NULL, NULL, public.zz_sha('R7'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('unknown location refused', u_a, 'authenticated',
    public.zz_cb(v_biz, NULL, gen_random_uuid(), public.zz_sha('R8'), NULL, NULL), '42501:pos_forbidden');

  -- P4: cross-tenant
  PERFORM public.zz_expect('P4 user of business 1 refused in business 2', u_a, 'authenticated',
    public.zz_cb(v_biz2, NULL, v_l2, public.zz_sha('T1'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P4 business-1 id with a business-2 location refused', u_a, 'authenticated',
    public.zz_cb(v_biz, NULL, v_l2, public.zz_sha('T2'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P4 same cross-tenant location refused even for a business-wide user', u_all, 'authenticated',
    public.zz_cb(v_biz, NULL, v_l2, public.zz_sha('T3'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('import before pos_settings exists fails with pos_settings_missing', u_all, 'authenticated',
    public.zz_cb(v_biz2, NULL, v_l2, public.zz_sha('T4'), NULL, NULL), '23514:pos_settings_missing');
  PERFORM public.zz_check('no business-2 batch exists after the refusals',
    (SELECT count(*) FROM public.pos_import_batches WHERE business_id = v_biz2) = 0, 'ok');
  INSERT INTO public.pos_settings (business_id, currency) VALUES (v_biz2, 'USD');
  v_b2 := public.zz_mkb(u_all, v_biz2, v_l2, 'B2');
  PERFORM public.zz_expect('P4 business-1 user cannot stage rows into a business-2 batch', u_a, 'authenticated',
    public.zz_st(v_b2, '[{"row_number":1}]', '[]', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P4 business-1 user cannot set status on a business-2 batch', u_a, 'authenticated',
    public.zz_ss(v_b2, 'validated', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P4 business-1 user cannot cancel a business-2 batch', u_a, 'authenticated',
    public.zz_cn(v_b2, NULL), '42501:pos_forbidden');
  v_c := public.zz_count(u_a, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = %L::uuid', v_b2));
  PERFORM public.zz_check('P4 business-1 user cannot see a business-2 batch', v_c = 0, 'count=' || v_c);

  -- Input validation (no batch may be created)
  v_c := (SELECT count(*) FROM public.pos_import_batches WHERE business_id = v_biz);
  PERFORM public.zz_expect('bad sha (not hex) refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, 'zz.csv', 'zzz', 1000, NULL, NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('upper-case sha refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, 'zz.csv', upper(public.zz_sha('V1')), 1000, NULL, NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('empty filename refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, '', public.zz_sha('V2'), 1000, NULL, NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('filename over 255 characters refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, repeat('x', 256), public.zz_sha('V3'), 1000, NULL, NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('size 0 refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, 'zz.csv', public.zz_sha('V4'), 0, NULL, NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('size over 2 MB refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, 'zz.csv', public.zz_sha('V5'), 2097153, NULL, NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('options that are not an object refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, 'zz.csv', public.zz_sha('V6'), 1000, '[]', NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('allow_reimport as a string refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, 'zz.csv', public.zz_sha('V7'), 1000, '{"allow_reimport":"yes"}', NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('allow_reimport as a number refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, 'zz.csv', public.zz_sha('V8'), 1000, '{"allow_reimport":1}', NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('options over 20000 bytes refused', u_a, 'authenticated',
    public.zz_cbx(v_biz, NULL, v_la, 'zz.csv', public.zz_sha('V9'), 1000, v_big, NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_check('bad input created no batch',
    (SELECT count(*) FROM public.pos_import_batches WHERE business_id = v_biz) = v_c, 'before=' || v_c);

  -- ===== C. stage_rows =====
  PERFORM public.zz_expect('stage 3 rows and 2 errors into the branch-A batch', u_a, 'authenticated',
    public.zz_st(v_ba, v_rows3, v_errs2, NULL), 'OK');
  PERFORM public.zz_check('staged data: 3 rows, 2 errors linked to their rows, batch parsed with row_count 3',
    (SELECT count(*) FROM public.pos_import_rows WHERE batch_id = v_ba) = 3
    AND (SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id = v_ba) = 2
    AND (SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id = v_ba AND row_id IS NOT NULL) = 2
    AND EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_ba AND status = 'parsed' AND row_count = 3),
    'rows=' || (SELECT count(*) FROM public.pos_import_rows WHERE batch_id = v_ba));
  PERFORM public.zz_expect('import-key-only user cannot stage rows', u_imp, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":50}]', '[]', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('inventory-only user cannot stage rows', u_inv, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":50}]', '[]', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('user with no role cannot stage rows', u_none, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":50}]', '[]', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('anon cannot stage rows', NULL, 'anon',
    public.zz_st(v_ba, '[{"row_number":50}]', '[]', NULL), '42501:permission denied for function pos_import_stage_rows');
  PERFORM public.zz_expect('duplicate row_number refused by the unique key', u_a, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":1}]', '[]', NULL),
    '23505:duplicate key value violates unique constraint "pos_import_rows_batch_row_unique"');
  PERFORM public.zz_expect('row staged as committed refused', u_a, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":60,"status":"committed"}]', '[]', NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('row staged as skipped refused', u_a, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":61,"status":"skipped"}]', '[]', NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('unknown row status refused by the table CHECK', u_a, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":62,"status":"bogus"}]', '[]', NULL),
    '23514:new row for relation "pos_import_rows" violates check constraint');
  PERFORM public.zz_expect('row_number 0 refused by the table CHECK', u_a, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":0}]', '[]', NULL),
    '23514:new row for relation "pos_import_rows" violates check constraint');
  PERFORM public.zz_expect('unknown match_kind refused by the table CHECK', u_a, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":63,"match_kind":"bogus"}]', '[]', NULL),
    '23514:new row for relation "pos_import_rows" violates check constraint');
  PERFORM public.zz_expect('error severity fatal refused by the table CHECK', u_a, 'authenticated',
    public.zz_st(v_ba, '[]', '[{"row_number":1,"severity":"fatal","code":"x","message":"m"}]', NULL),
    '23514:new row for relation "pos_import_row_errors" violates check constraint');
  PERFORM public.zz_expect('empty error code refused by the table CHECK', u_a, 'authenticated',
    public.zz_st(v_ba, '[]', '[{"row_number":1,"severity":"error","code":"","message":"m"}]', NULL),
    '23514:new row for relation "pos_import_row_errors" violates check constraint');
  PERFORM public.zz_expect('501 rows in one call refused', u_a, 'authenticated',
    format($q$SELECT public.pos_import_stage_rows(%L::uuid,(SELECT jsonb_agg(jsonb_build_object('row_number', g)) FROM generate_series(100,600) g),'[]'::jsonb)$q$, v_ba),
    '23514:pos_import_bad_input');
  PERFORM public.zz_expect('2001 errors in one call refused', u_a, 'authenticated',
    format($q$SELECT public.pos_import_stage_rows(%L::uuid,'[]'::jsonb,(SELECT jsonb_agg(jsonb_build_object('row_number',1,'severity','error','code','x','message','m')) FROM generate_series(1,2001)))$q$, v_ba),
    '23514:pos_import_bad_input');
  PERFORM public.zz_expect('rows payload that is an object refused', u_a, 'authenticated',
    public.zz_st(v_ba, '{"row_number":70}', '[]', NULL), '23514:pos_import_bad_input');
  PERFORM public.zz_expect('row over 128 KB refused with pos_import_row_too_large', u_a, 'authenticated',
    format($q$SELECT public.pos_import_stage_rows(%L::uuid,jsonb_build_array(jsonb_build_object('row_number',71,'raw',jsonb_build_object('k',repeat('x',131100)))),'[]'::jsonb)$q$, v_ba),
    '23514:pos_import_row_too_large');
  PERFORM public.zz_expect('NULL rows and NULL errors accepted as empty', u_a, 'authenticated',
    public.zz_st(v_ba, NULL, NULL, NULL), 'OK');
  PERFORM public.zz_check('failed stage calls left the batch at 3 rows and 2 errors',
    (SELECT count(*) FROM public.pos_import_rows WHERE batch_id = v_ba) = 3
    AND (SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id = v_ba) = 2, 'ok');

  PERFORM public.zz_expect('business-wide user stages 2 rows and 1 error into the branch-B batch', u_all, 'authenticated',
    public.zz_st(v_bb, '[{"row_number":1,"raw":{},"status":"valid"},{"row_number":2,"raw":{},"status":"valid"}]',
                 '[{"row_number":1,"severity":"warning","code":"w","message":"m"}]', NULL), 'OK');
  PERFORM public.zz_expect('business-wide user stages 1 row into the no-branch batch', u_all, 'authenticated',
    public.zz_st(v_b0, '[{"row_number":1,"raw":{},"status":"valid"}]', '[]', NULL), 'OK');
  PERFORM public.zz_expect('business-wide user stages 1 row into the business-2 batch', u_all, 'authenticated',
    public.zz_st(v_b2, '[{"row_number":1,"raw":{},"status":"valid"}]', '[]', NULL), 'OK');
  SELECT id INTO v_row2 FROM public.pos_import_rows WHERE batch_id = v_b2 LIMIT 1;
  PERFORM public.zz_expect('branch-A user cannot stage into a branch-B batch', u_a, 'authenticated',
    public.zz_st(v_bb, '[{"row_number":90}]', '[]', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('branch-A user cannot stage into a no-branch batch', u_a, 'authenticated',
    public.zz_st(v_b0, '[{"row_number":90}]', '[]', NULL), '42501:pos_forbidden');

  -- error limit: 12 x 2000 = 24000, +1000 = 25000 accepted, one more refused
  v_blim := public.zz_mkb(u_a, v_biz, v_la, 'LIM');
  v_t := 'OK';
  FOR i IN 1..12 LOOP
    v_t := public.zz_try(u_a, 'authenticated',
      format($q$SELECT public.pos_import_stage_rows(%L::uuid,'[]'::jsonb,(SELECT jsonb_agg(jsonb_build_object('row_number',1,'severity','error','code','x','message','m')) FROM generate_series(1,2000)))$q$, v_blim));
    EXIT WHEN v_t <> 'OK';
  END LOOP;
  v_c := (SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id = v_blim);
  PERFORM public.zz_check('twelve calls of 2000 errors accepted (24000 stored)', v_t = 'OK' AND v_c = 24000, v_t || ' count=' || v_c);
  v_t := public.zz_try(u_a, 'authenticated',
    format($q$SELECT public.pos_import_stage_rows(%L::uuid,'[]'::jsonb,(SELECT jsonb_agg(jsonb_build_object('row_number',1,'severity','error','code','x','message','m')) FROM generate_series(1,1000)))$q$, v_blim));
  v_c := (SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id = v_blim);
  PERFORM public.zz_check('1000 more errors accepted: exactly 25000 is allowed', v_t = 'OK' AND v_c = 25000, v_t || ' count=' || v_c);
  PERFORM public.zz_expect('the 25001st error is refused with pos_import_too_many_errors', u_a, 'authenticated',
    public.zz_st(v_blim, '[]', '[{"row_number":1,"severity":"error","code":"x","message":"m"}]', NULL),
    '23514:pos_import_too_many_errors');
  PERFORM public.zz_check('the refused error left the count at 25000',
    (SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id = v_blim) = 25000, 'ok');

  -- row limit: 10 x 500 = 5000 accepted, one more refused
  v_brows := public.zz_mkb(u_a, v_biz, v_la, 'ROWS');
  v_t := 'OK';
  FOR i IN 1..10 LOOP
    v_t := public.zz_try(u_a, 'authenticated',
      format($q$SELECT public.pos_import_stage_rows(%L::uuid,(SELECT jsonb_agg(jsonb_build_object('row_number', g)) FROM generate_series(%s,%s) g),'[]'::jsonb)$q$, v_brows, (i - 1) * 500 + 1, i * 500));
    EXIT WHEN v_t <> 'OK';
  END LOOP;
  v_c := (SELECT count(*) FROM public.pos_import_rows WHERE batch_id = v_brows);
  PERFORM public.zz_check('ten calls of 500 rows accepted (5000 stored, row_count 5000)',
    v_t = 'OK' AND v_c = 5000 AND EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_brows AND row_count = 5000),
    v_t || ' count=' || v_c);
  PERFORM public.zz_expect('row 5001 refused with pos_import_too_many_rows', u_a, 'authenticated',
    public.zz_st(v_brows, '[{"row_number":5001}]', '[]', NULL), '23514:pos_import_too_many_rows');
  PERFORM public.zz_check('the refused row left the count at 5000',
    (SELECT count(*) FROM public.pos_import_rows WHERE batch_id = v_brows) = 5000, 'ok');

  -- ===== D. P3: service_role with no user =====
  v_c := (SELECT count(*) FROM public.pos_import_batches WHERE business_id = v_biz);
  v_a1 := (SELECT count(*) FROM public.pos_audit_logs WHERE business_id = v_biz);
  PERFORM public.zz_expect('P3 service_role without a user cannot create a batch', NULL, 'service_role',
    public.zz_cb(v_biz, NULL, v_la, public.zz_sha('S1'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P3 service_role without a user cannot stage rows', NULL, 'service_role',
    public.zz_st(v_ba, '[{"row_number":80}]', '[]', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P3 service_role without a user cannot set status', NULL, 'service_role',
    public.zz_ss(v_ba, 'validated', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P3 service_role without a user cannot cancel', NULL, 'service_role',
    public.zz_cn(v_ba, NULL), '42501:pos_forbidden');
  PERFORM public.zz_check('P3 changed nothing: same batch and audit counts, batch still parsed with 3 rows',
    (SELECT count(*) FROM public.pos_import_batches WHERE business_id = v_biz) = v_c
    AND (SELECT count(*) FROM public.pos_audit_logs WHERE business_id = v_biz) = v_a1
    AND EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_ba AND status = 'parsed')
    AND (SELECT count(*) FROM public.pos_import_rows WHERE batch_id = v_ba) = 3, 'ok');

  -- ===== E. visibility and closed writes =====
  v_ids := ARRAY[v_ba, v_bb, v_b0]::text;
  v_c := public.zz_count(u_a, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('branch-A user sees only the branch-A batch (1 of 3)', v_c = 1, 'count=' || v_c);
  v_c := public.zz_count(u_all, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('business-wide user sees all 3 batches', v_c = 3, 'count=' || v_c);
  v_c := public.zz_count(u_imp, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('import-key-only user sees 0 batches', v_c = 0, 'count=' || v_c);
  v_c := public.zz_count(u_inv, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('inventory-only user sees 0 batches', v_c = 0, 'count=' || v_c);
  v_c := public.zz_count(u_none, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('user with no role sees 0 batches', v_c = 0, 'count=' || v_c);
  PERFORM public.zz_expect('anon cannot select batches', NULL, 'anon',
    'SELECT count(*) FROM public.pos_import_batches', '42501:');
  v_c := public.zz_count(u_a, 'authenticated', format('SELECT count(*) FROM public.pos_import_rows WHERE batch_id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('branch-A user sees only the 3 rows of the branch-A batch', v_c = 3, 'count=' || v_c);
  v_c := public.zz_count(u_all, 'authenticated', format('SELECT count(*) FROM public.pos_import_rows WHERE batch_id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('business-wide user sees all 6 rows', v_c = 6, 'count=' || v_c);
  v_c := public.zz_count(u_a, 'authenticated', format('SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('branch-A user sees only the 2 errors of the branch-A batch', v_c = 2, 'count=' || v_c);
  v_c := public.zz_count(u_all, 'authenticated', format('SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('business-wide user sees all 3 errors', v_c = 3, 'count=' || v_c);
  v_c := public.zz_count(u_none, 'authenticated', format('SELECT count(*) FROM public.pos_import_rows WHERE batch_id = ANY(%L::uuid[])', v_ids));
  PERFORM public.zz_check('user with no role sees 0 rows', v_c = 0, 'count=' || v_c);

  PERFORM public.zz_expect('authenticated cannot insert into batches', u_all, 'authenticated',
    format($q$INSERT INTO public.pos_import_batches (business_id) VALUES (%L::uuid)$q$, v_biz),
    '42501:');
  PERFORM public.zz_expect('authenticated cannot update batches', u_all, 'authenticated',
    format($q$UPDATE public.pos_import_batches SET status = 'cancelled' WHERE id = %L::uuid$q$, v_ba),
    '42501:');
  PERFORM public.zz_expect('authenticated cannot delete batches', u_all, 'authenticated',
    format($q$DELETE FROM public.pos_import_batches WHERE id = %L::uuid$q$, v_ba),
    '42501:');
  PERFORM public.zz_expect('authenticated cannot insert rows', u_all, 'authenticated',
    format($q$INSERT INTO public.pos_import_rows (batch_id, business_id, row_number) VALUES (%L::uuid, %L::uuid, 777)$q$, v_ba, v_biz),
    '42501:');
  PERFORM public.zz_expect('authenticated cannot insert errors', u_all, 'authenticated',
    format($q$INSERT INTO public.pos_import_row_errors (batch_id, business_id, row_number, severity, code, message) VALUES (%L::uuid, %L::uuid, 1, 'error', 'x', 'm')$q$, v_ba, v_biz),
    '42501:');
  PERFORM public.zz_expect('service_role cannot insert into batches', NULL, 'service_role',
    format($q$INSERT INTO public.pos_import_batches (business_id) VALUES (%L::uuid)$q$, v_biz),
    '42501:');
  PERFORM public.zz_expect('service_role cannot update rows', NULL, 'service_role',
    format($q$UPDATE public.pos_import_rows SET status = 'valid' WHERE batch_id = %L::uuid$q$, v_ba),
    '42501:');
  PERFORM public.zz_expect('authenticated cannot read the fingerprint table', u_all, 'authenticated',
    'SELECT count(*) FROM public.pos_import_committed_files', '42501:');
  PERFORM public.zz_expect('service_role cannot read the fingerprint table', NULL, 'service_role',
    'SELECT count(*) FROM public.pos_import_committed_files', '42501:');
  PERFORM public.zz_expect('anon cannot read the fingerprint table', NULL, 'anon',
    'SELECT count(*) FROM public.pos_import_committed_files', '42501:');
  PERFORM public.zz_expect('authenticated cannot insert into the fingerprint table', u_all, 'authenticated',
    format($q$INSERT INTO public.pos_import_committed_files (business_id, file_sha256) VALUES (%L::uuid, %L)$q$, v_biz, public.zz_sha('NOPE')),
    '42501:');

  -- Privilege checks behind the 42501 refusals above (a bare 42501 could also be an RLS refusal)
  PERFORM public.zz_check('no INSERT, UPDATE or DELETE privilege on the 3 import tables for authenticated or service_role',
    NOT EXISTS (SELECT 1 FROM unnest(ARRAY['pos_import_batches','pos_import_rows','pos_import_row_errors']) t,
                       unnest(ARRAY['authenticated','service_role']) r
                 WHERE has_any_column_privilege(r, 'public.' || t, 'INSERT') OR has_any_column_privilege(r, 'public.' || t, 'UPDATE')
                    OR has_table_privilege(r, 'public.' || t, 'DELETE')), 'ok');
  PERFORM public.zz_check('anon has no SELECT privilege on the 3 import tables',
    NOT EXISTS (SELECT 1 FROM unnest(ARRAY['pos_import_batches','pos_import_rows','pos_import_row_errors']) t
                 WHERE has_any_column_privilege('anon', 'public.' || t, 'SELECT')), 'ok');
  PERFORM public.zz_check('no privilege at all on the fingerprint table for anon, authenticated or service_role',
    NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r,
                       unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) pr
                 WHERE has_any_column_privilege(r, 'public.pos_import_committed_files', pr))
    AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r,
                           unnest(ARRAY['DELETE','TRUNCATE','TRIGGER']) pr
                     WHERE has_table_privilege(r, 'public.pos_import_committed_files', pr)), 'ok');
  -- ===== F. set_status =====
  PERFORM public.zz_expect('NULL status refused', u_a, 'authenticated', public.zz_ss(v_ba, NULL, NULL), '23514:pos_import_bad_status');
  PERFORM public.zz_expect('status committed cannot be set by a user', u_a, 'authenticated', public.zz_ss(v_ba, 'committed', NULL), '23514:pos_import_bad_status');
  PERFORM public.zz_expect('unknown status refused', u_a, 'authenticated', public.zz_ss(v_ba, 'bogus', NULL), '23514:pos_import_bad_status');
  PERFORM public.zz_expect('previewed straight from parsed refused', u_a, 'authenticated', public.zz_ss(v_ba, 'previewed', NULL), '23514:pos_import_bad_status');
  PERFORM public.zz_expect('summary that is not an object refused', u_a, 'authenticated', public.zz_ss(v_ba, 'validated', '[]'), '23514:pos_import_bad_status');
  PERFORM public.zz_expect('summary over 20000 bytes refused', u_a, 'authenticated', public.zz_ss(v_ba, 'validated', v_big), '23514:pos_import_bad_status');
  PERFORM public.zz_check('refused status changes left the batch parsed',
    EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_ba AND status = 'parsed'), 'ok');
  PERFORM public.zz_expect('import-key-only user cannot set status', u_imp, 'authenticated', public.zz_ss(v_ba, 'validated', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('branch-A user cannot set status on a branch-B batch', u_a, 'authenticated', public.zz_ss(v_bb, 'validated', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('branch-A user cannot set status on a no-branch batch', u_a, 'authenticated', public.zz_ss(v_b0, 'validated', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('parsed to validated with a summary', u_a, 'authenticated', public.zz_ss(v_ba, 'validated', '{"ok":1}'), 'OK');
  PERFORM public.zz_check('validated: status, summary, and exactly one validation_completed audit row by this user',
    EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_ba AND status = 'validated' AND summary ->> 'ok' = '1')
    AND (SELECT count(*) FROM public.pos_audit_logs a WHERE a.event_type = 'pos_import_validation_completed'
          AND a.details ->> 'batch_id' = v_ba::text AND a.actor_user_id = u_a
          AND a.details ->> 'row_count' = '3' AND a.details -> 'status_counts' ->> 'warning' = '1') = 1,
    'audit rows=' || (SELECT count(*) FROM public.pos_audit_logs a WHERE a.event_type = 'pos_import_validation_completed' AND a.details ->> 'batch_id' = v_ba::text));
  PERFORM public.zz_expect('rows cannot be staged once the batch is validated', u_a, 'authenticated',
    public.zz_st(v_ba, '[{"row_number":91}]', '[]', NULL), '23514:pos_import_bad_status');
  PERFORM public.zz_expect('validated to previewed', u_a, 'authenticated', public.zz_ss(v_ba, 'previewed', NULL), 'OK');
  PERFORM public.zz_check('batch is previewed',
    EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_ba AND status = 'previewed'), 'ok');

  -- ===== G. cancel (P6) and status limits =====
  v_bc := public.zz_mkb(u_a, v_biz, v_la, 'CAN');
  PERFORM public.zz_expect('import-key-only user cannot cancel', u_imp, 'authenticated', public.zz_cn(v_bc, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('branch-A user cannot cancel a branch-B batch', u_a, 'authenticated', public.zz_cn(v_bb, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('branch-A user cannot cancel a no-branch batch', u_a, 'authenticated', public.zz_cn(v_b0, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('P6 user cancels an uploaded batch', u_a, 'authenticated', public.zz_cn(v_bc, NULL), 'OK');
  PERFORM public.zz_check('P6 exactly one batch_cancelled audit row: actor = cancelling user, previous status, filename',
    (SELECT count(*) FROM public.pos_audit_logs a WHERE a.event_type = 'pos_import_batch_cancelled'
        AND a.details ->> 'batch_id' = v_bc::text AND a.actor_user_id = u_a
        AND a.details ->> 'previous_status' = 'uploaded' AND a.details ->> 'filename' = 'zz.csv') = 1,
    'rows=' || (SELECT count(*) FROM public.pos_audit_logs a WHERE a.event_type = 'pos_import_batch_cancelled' AND a.details ->> 'batch_id' = v_bc::text));
  PERFORM public.zz_check('cancelled batch has status cancelled',
    EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_bc AND status = 'cancelled'), 'ok');
  v_t := public.zz_val(u_a, 'authenticated', public.zz_cn(v_bc, 'already_cancelled'));
  PERFORM public.zz_check('cancelling again reports already_cancelled', v_t = 'true', COALESCE(v_t, 'null'));
  PERFORM public.zz_check('the second cancel wrote no extra audit row',
    (SELECT count(*) FROM public.pos_audit_logs a WHERE a.event_type = 'pos_import_batch_cancelled' AND a.details ->> 'batch_id' = v_bc::text) = 1, 'ok');
  PERFORM public.zz_expect('rows cannot be staged into a cancelled batch', u_a, 'authenticated',
    public.zz_st(v_bc, '[{"row_number":1}]', '[]', NULL), '23514:pos_import_bad_status');
  PERFORM public.zz_expect('status cannot be set on a cancelled batch', u_a, 'authenticated',
    public.zz_ss(v_bc, 'validated', NULL), '23514:pos_import_bad_status');
  v_bcm := public.zz_mkbatch(v_biz, v_br_a, v_la, public.zz_sha('CMT'), 'committing', now() - interval '1 day', u_a);
  v_bcd := public.zz_mkbatch(v_biz, v_br_a, v_la, public.zz_sha('CMD'), 'committed', now() + interval '10 days', u_a);
  v_bfl := public.zz_mkbatch(v_biz, v_br_a, v_la, public.zz_sha('FLD'), 'failed', now() + interval '10 days', u_a);
  PERFORM public.zz_expect('a committing batch cannot be cancelled', u_a, 'authenticated', public.zz_cn(v_bcm, NULL), '23514:pos_import_bad_status');
  PERFORM public.zz_expect('a committed batch cannot be cancelled', u_a, 'authenticated', public.zz_cn(v_bcd, NULL), '23514:pos_import_bad_status');
  PERFORM public.zz_expect('a failed batch can be cancelled', u_a, 'authenticated', public.zz_cn(v_bfl, NULL), 'OK');
  PERFORM public.zz_check('the failed batch is now cancelled',
    EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_bfl AND status = 'cancelled'), 'ok');

  -- ===== H. location rules: archived, moved, gone =====
  v_barch := public.zz_mkb(u_a, v_biz, v_larch, 'ARCH');
  PERFORM public.zz_expect('archive a location (postgres)', NULL, 'postgres',
    format($q$UPDATE public.inventory_locations SET status = 'archived' WHERE id = %L::uuid$q$, v_larch), 'OK');
  PERFORM public.zz_expect('stage rows into a batch whose location is archived', u_a, 'authenticated',
    public.zz_st(v_barch, '[{"row_number":1}]', '[]', NULL), '23514:pos_import_location_inactive');
  PERFORM public.zz_expect('set status on a batch whose location is archived', u_a, 'authenticated',
    public.zz_ss(v_barch, 'validated', NULL), '23514:pos_import_location_inactive');
  PERFORM public.zz_expect('create a batch at an archived location refused', u_a, 'authenticated',
    public.zz_cb(v_biz, NULL, v_larch, public.zz_sha('ARCH2'), NULL, NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('cancel still works when the location is archived', u_a, 'authenticated', public.zz_cn(v_barch, NULL), 'OK');

  v_bmv := public.zz_mkb(u_a, v_biz, v_lmv, 'MOVE');
  PERFORM public.zz_expect('branch-A user stages a row before the location moves', u_a, 'authenticated',
    public.zz_st(v_bmv, '[{"row_number":1}]', '[]', NULL), 'OK');
  PERFORM public.zz_expect('move the location to branch B (postgres)', NULL, 'postgres',
    format($q$UPDATE public.inventory_locations SET branch_id = %L::uuid WHERE id = %L::uuid$q$, v_br_b, v_lmv), 'OK');
  PERFORM public.zz_expect('after the move the branch-A user can no longer stage', u_a, 'authenticated',
    public.zz_st(v_bmv, '[{"row_number":2}]', '[]', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('after the move the branch-A user can no longer cancel', u_a, 'authenticated',
    public.zz_cn(v_bmv, NULL), '42501:pos_forbidden');
  v_c := public.zz_count(u_a, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = %L::uuid', v_bmv));
  PERFORM public.zz_check('after the move the branch-A user can no longer see the batch', v_c = 0, 'count=' || v_c);
  PERFORM public.zz_expect('business-wide user can still stage after the move', u_all, 'authenticated',
    public.zz_st(v_bmv, '[{"row_number":2}]', '[]', NULL), 'OK');
  v_c := public.zz_count(u_all, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = %L::uuid', v_bmv));
  PERFORM public.zz_check('business-wide user still sees the moved batch', v_c = 1, 'count=' || v_c);

  v_bgone := public.zz_mkb(u_a, v_biz, v_lgone, 'GONE');
  PERFORM public.zz_expect('delete the location (postgres, our own fixture)', NULL, 'postgres',
    format($q$DELETE FROM public.inventory_locations WHERE id = %L::uuid$q$, v_lgone), 'OK');
  PERFORM public.zz_check('deleting the location cleared only location_id (business and branch kept)',
    EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_bgone AND location_id IS NULL AND business_id = v_biz AND branch_id = v_br_a), 'ok');
  PERFORM public.zz_expect('gone location: branch-A user cannot stage (needs business-wide access)', u_a, 'authenticated',
    public.zz_st(v_bgone, '[{"row_number":1}]', '[]', NULL), '42501:pos_forbidden');
  PERFORM public.zz_expect('gone location: branch-A user cannot cancel', u_a, 'authenticated',
    public.zz_cn(v_bgone, NULL), '42501:pos_forbidden');
  v_c := public.zz_count(u_a, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = %L::uuid', v_bgone));
  PERFORM public.zz_check('gone location: branch-A user cannot see the batch', v_c = 0, 'count=' || v_c);
  PERFORM public.zz_expect('gone location: business-wide user passes the permission check but the location is inactive', u_all, 'authenticated',
    public.zz_st(v_bgone, '[{"row_number":1}]', '[]', NULL), '23514:pos_import_location_inactive');
  v_c := public.zz_count(u_all, 'authenticated', format('SELECT count(*) FROM public.pos_import_batches WHERE id = %L::uuid', v_bgone));
  PERFORM public.zz_check('gone location: business-wide user sees the batch', v_c = 1, 'count=' || v_c);
  PERFORM public.zz_expect('gone location: business-wide user can cancel', u_all, 'authenticated', public.zz_cn(v_bgone, NULL), 'OK');

  -- ===== I. permanent fingerprint, re-import, cleanup (P5) =====
  v_bfp := public.zz_mkbatch(v_biz, v_br_b, v_lb, public.zz_sha('FP'), 'committed', now() - interval '1 day', u_all);
  PERFORM public.zz_expect('record a committed file in the fingerprint table (postgres)', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_committed_files (business_id, file_sha256, batch_id, committed_by) VALUES (%L::uuid, %L, %L::uuid, %L::uuid)$q$,
           v_biz, public.zz_sha('FP'), v_bfp, u_all), 'OK');
  v_t := public.zz_val(u_a, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), NULL, 'existing_committed'));
  PERFORM public.zz_check('the same file is refused with existing_committed = true', v_t = 'true', COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_a, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), NULL, 'batch_id'));
  PERFORM public.zz_check('a refused duplicate returns no batch_id', v_t IS NULL, COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_a, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), NULL, 'existing_committed_batch_id'));
  PERFORM public.zz_check('the old batch id is hidden from a user who cannot view its location', v_t IS NULL, COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_all, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), NULL, 'existing_committed_batch_id'));
  PERFORM public.zz_check('a business-wide user sees the old batch id', v_t = v_bfp::text, COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_a, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), NULL, 'existing_committed_at'));
  PERFORM public.zz_check('the refusal carries the commit date', v_t IS NOT NULL AND v_t NOT LIKE 'ERR:%', COALESCE(v_t, 'null'));
  PERFORM public.zz_check('no new batch was created for the refused file',
    (SELECT count(*) FROM public.pos_import_batches WHERE business_id = v_biz AND file_sha256 = public.zz_sha('FP') AND status <> 'committed') = 0, 'ok');
  PERFORM public.zz_expect('two committed batches may share a hash (first)', NULL, 'postgres',
    format($q$SELECT public.zz_mkbatch(%L::uuid, %L::uuid, %L::uuid, %L, 'committed', now() + interval '5 days', %L::uuid)$q$, v_biz, v_br_a, v_la, public.zz_sha('DUP'), u_a), 'OK');
  PERFORM public.zz_expect('two committed batches may share a hash (second: the old unique index is gone)', NULL, 'postgres',
    format($q$SELECT public.zz_mkbatch(%L::uuid, %L::uuid, %L::uuid, %L, 'committed', now() + interval '5 days', %L::uuid)$q$, v_biz, v_br_a, v_la, public.zz_sha('DUP'), u_a), 'OK');

  PERFORM public.zz_expect('P5 authenticated cannot call the cleanup RPC', u_all, 'authenticated', public.zz_cl(v_ba, NULL),
    '42501:permission denied for function pos_import_cleanup_expired_batch');
  PERFORM public.zz_expect('P5 anon cannot call the cleanup RPC', NULL, 'anon', public.zz_cl(v_ba, NULL),
    '42501:permission denied for function pos_import_cleanup_expired_batch');
  v_bx := public.zz_mkb(u_a, v_biz, v_la, 'CLN');
  v_t := public.zz_val(NULL, 'service_role', public.zz_cl(v_bx, 'reason'));
  PERFORM public.zz_check('P5 cleanup skips a batch that has not expired', v_t = 'not_expired', COALESCE(v_t, 'null'));
  PERFORM public.zz_check('P5 the unexpired batch still exists and no cleanup audit row was written',
    EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_bx)
    AND (SELECT count(*) FROM public.pos_audit_logs a WHERE a.event_type = 'pos_import_retention_cleanup' AND a.details ->> 'batch_id' = v_bx::text) = 0, 'ok');
  v_t := public.zz_val(NULL, 'service_role', public.zz_cl(gen_random_uuid(), 'reason'));
  PERFORM public.zz_check('cleanup of an unknown batch returns not_found', v_t = 'not_found', COALESCE(v_t, 'null'));
  v_t := public.zz_val(NULL, 'service_role', public.zz_cl(v_bcm, 'reason'));
  PERFORM public.zz_check('P5 cleanup skips an expired batch that is committing', v_t = 'committing', COALESCE(v_t, 'null'));
  PERFORM public.zz_check('P5 the committing batch still exists and no cleanup audit row was written',
    EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_bcm AND status = 'committing')
    AND (SELECT count(*) FROM public.pos_audit_logs a WHERE a.event_type = 'pos_import_retention_cleanup' AND a.details ->> 'batch_id' = v_bcm::text) = 0, 'ok');
  PERFORM public.zz_expect('stage 1 row and 1 error into the cleanup batch', u_a, 'authenticated',
    public.zz_st(v_bx, '[{"row_number":1,"raw":{},"status":"valid"}]', '[{"row_number":1,"severity":"warning","code":"w","message":"m"}]', NULL), 'OK');
  PERFORM public.zz_expect('expire the cleanup batch (postgres)', NULL, 'postgres',
    format($q$UPDATE public.pos_import_batches SET expires_at = now() - interval '1 day' WHERE id = %L::uuid$q$, v_bx), 'OK');
  v_t := public.zz_val(NULL, 'service_role', public.zz_cl(v_bx, 'reason'));
  PERFORM public.zz_check('P5 service_role cleans up an expired non-committing batch', v_t = 'expired', COALESCE(v_t, 'null'));
  PERFORM public.zz_check('P5 the batch, its rows and its errors are gone',
    NOT EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_bx)
    AND (SELECT count(*) FROM public.pos_import_rows WHERE batch_id = v_bx) = 0
    AND (SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id = v_bx) = 0, 'ok');
  PERFORM public.zz_check('P5 exactly one retention_cleanup audit row: NULL actor, no filename, hash and counts kept',
    (SELECT count(*) FROM public.pos_audit_logs a
      WHERE a.event_type = 'pos_import_retention_cleanup' AND a.details ->> 'batch_id' = v_bx::text
        AND a.actor_user_id IS NULL AND NOT (a.details ? 'filename')
        AND a.details ->> 'file_sha256' = public.zz_sha('CLN')
        AND a.details ->> 'row_count' = '1' AND a.details ->> 'error_count' = '1') = 1,
    'rows=' || (SELECT count(*) FROM public.pos_audit_logs a WHERE a.event_type = 'pos_import_retention_cleanup' AND a.details ->> 'batch_id' = v_bx::text));
  v_t := public.zz_val(NULL, 'service_role', public.zz_cl(v_bx, 'reason'));
  PERFORM public.zz_check('cleaning the same batch again returns not_found', v_t = 'not_found', COALESCE(v_t, 'null'));

  v_t := public.zz_val(NULL, 'service_role', public.zz_cl(v_bfp, 'reason'));
  PERFORM public.zz_check('P5 cleanup deletes an expired committed batch', v_t = 'expired', COALESCE(v_t, 'null'));
  PERFORM public.zz_check('the fingerprint record survives cleanup with its batch id cleared',
    (SELECT count(*) FROM public.pos_import_committed_files WHERE business_id = v_biz AND file_sha256 = public.zz_sha('FP')) = 1
    AND EXISTS (SELECT 1 FROM public.pos_import_committed_files WHERE business_id = v_biz AND file_sha256 = public.zz_sha('FP')
                  AND batch_id IS NULL AND committed_by = u_all AND commit_count = 1)
    AND NOT EXISTS (SELECT 1 FROM public.pos_import_batches WHERE id = v_bfp), 'ok');
  v_t := public.zz_val(u_all, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), NULL, 'existing_committed'));
  PERFORM public.zz_check('after cleanup the same file is still refused', v_t = 'true', COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_all, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), NULL, 'existing_committed_batch_id'));
  PERFORM public.zz_check('after cleanup no old batch id is returned', v_t IS NULL, COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_all, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), NULL, 'existing_committed_at'));
  PERFORM public.zz_check('after cleanup the refusal still carries the commit date', v_t IS NOT NULL AND v_t NOT LIKE 'ERR:%', COALESCE(v_t, 'null'));

  v_t := public.zz_val(u_all, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), '{"allow_reimport":true}', 'batch_id'));
  PERFORM public.zz_check('allow_reimport = true creates a new batch for a committed file', v_t IS NOT NULL AND v_t NOT LIKE 'ERR:%', COALESCE(v_t, 'null'));
  PERFORM public.zz_check('the re-import is audited: reimport_of_committed_file = true and previous_commit_at present',
    v_t IS NOT NULL AND v_t NOT LIKE 'ERR:%'
    AND (SELECT count(*) FROM public.pos_audit_logs a WHERE a.event_type = 'pos_import_batch_created'
          AND a.details ->> 'batch_id' = v_t AND a.details ->> 'reimport_of_committed_file' = 'true'
          AND a.details ->> 'previous_commit_at' IS NOT NULL AND a.actor_user_id = u_all) = 1, COALESCE(v_t, 'null'));
  PERFORM public.zz_check('the fingerprint record is unchanged by a re-import batch (still one row, count 1)',
    (SELECT count(*) FROM public.pos_import_committed_files WHERE business_id = v_biz AND file_sha256 = public.zz_sha('FP')) = 1
    AND EXISTS (SELECT 1 FROM public.pos_import_committed_files WHERE business_id = v_biz AND file_sha256 = public.zz_sha('FP') AND commit_count = 1), 'ok');
  v_t := public.zz_val(u_all, 'authenticated', public.zz_cb(v_biz, NULL, v_la, public.zz_sha('FP'), '{"allow_reimport":false}', 'existing_committed'));
  PERFORM public.zz_check('allow_reimport = false still refuses the file', v_t = 'true', COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_all, 'authenticated', public.zz_cb(v_biz2, NULL, v_l2, public.zz_sha('FP'), NULL, 'batch_id'));
  PERFORM public.zz_check('the same file hash in another business is not blocked', v_t IS NOT NULL AND v_t NOT LIKE 'ERR:%', COALESCE(v_t, 'null'));

  -- ===== J. table constraints (postgres) =====
  PERFORM public.zz_expect('batch with a location of another business refused by the composite FK', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_batches (business_id, location_id, source_filename, file_sha256, file_size_bytes, currency) VALUES (%L::uuid, %L::uuid, 'x.csv', %L, 1, 'USD')$q$, v_biz, v_l2, public.zz_sha('J1')),
    '23503:insert or update on table "pos_import_batches" violates foreign key constraint "pos_import_batches_location_fk"');
  PERFORM public.zz_expect('batch with a branch of another business refused by the composite FK', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_batches (business_id, branch_id, source_filename, file_sha256, file_size_bytes, currency) VALUES (%L::uuid, %L::uuid, 'x.csv', %L, 1, 'USD')$q$, v_biz, v_br2, public.zz_sha('J2')),
    '23503:insert or update on table "pos_import_batches" violates foreign key constraint "pos_import_batches_branch_fk"');
  PERFORM public.zz_expect('row of another business refused by the batch composite FK', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_rows (batch_id, business_id, row_number) VALUES (%L::uuid, %L::uuid, 4000)$q$, v_ba, v_biz2),
    '23503:insert or update on table "pos_import_rows" violates foreign key constraint "pos_import_rows_batch_business_fk"');
  PERFORM public.zz_expect('error pointing at a row of another business refused by the row composite FK', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_row_errors (batch_id, business_id, row_id, row_number, severity, code, message) VALUES (%L::uuid, %L::uuid, %L::uuid, 1, 'error', 'x', 'm')$q$, v_ba, v_biz, v_row2),
    '23503:insert or update on table "pos_import_row_errors" violates foreign key constraint "pos_import_errors_row_fk"');
  PERFORM public.zz_expect('fingerprint pointing at a batch of another business refused by the composite FK', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_committed_files (business_id, file_sha256, batch_id) VALUES (%L::uuid, %L, %L::uuid)$q$, v_biz, public.zz_sha('J3'), v_b2),
    '23503:insert or update on table "pos_import_committed_files" violates foreign key constraint "pos_import_committed_files_batch_fk"');
  PERFORM public.zz_expect('second fingerprint for the same business and hash refused', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_committed_files (business_id, file_sha256) VALUES (%L::uuid, %L)$q$, v_biz, public.zz_sha('FP')),
    '23505:duplicate key value violates unique constraint "pos_import_committed_files_business_sha_key"');
  PERFORM public.zz_expect('fingerprint with last_committed_at before first_committed_at refused', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_committed_files (business_id, file_sha256, first_committed_at, last_committed_at) VALUES (%L::uuid, %L, now(), now() - interval '1 day')$q$, v_biz, public.zz_sha('J4')),
    '23514:new row for relation "pos_import_committed_files" violates check constraint "pos_import_committed_files_time_check"');
  PERFORM public.zz_expect('fingerprint with a bad hash refused', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_committed_files (business_id, file_sha256) VALUES (%L::uuid, 'nothex')$q$, v_biz),
    '23514:new row for relation "pos_import_committed_files" violates check constraint');
  PERFORM public.zz_expect('committed batch without committed_at refused', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_batches (business_id, source_filename, file_sha256, file_size_bytes, currency, status) VALUES (%L::uuid, 'x.csv', %L, 1, 'USD', 'committed')$q$, v_biz, public.zz_sha('J5')),
    '23514:new row for relation "pos_import_batches" violates check constraint "pos_import_batches_committed_at_check"');
  PERFORM public.zz_expect('row over 128 KB refused by the table CHECK (octet_length)', NULL, 'postgres',
    format($q$INSERT INTO public.pos_import_rows (batch_id, business_id, row_number, raw) VALUES (%L::uuid, %L::uuid, 9999, jsonb_build_object('k', (SELECT string_agg(md5(g::text), '') FROM generate_series(1, 5000) g)))$q$, v_ba, v_biz),
    '23514:new row for relation "pos_import_rows" violates check constraint');
  PERFORM public.zz_expect('row_count over 5000 refused by the table CHECK', NULL, 'postgres',
    format($q$UPDATE public.pos_import_batches SET row_count = 5001 WHERE id = %L::uuid$q$, v_ba),
    '23514:new row for relation "pos_import_batches" violates check constraint');

  -- ===== K. helper functions =====
  v_t := public.zz_val(u_a, 'authenticated', format('SELECT public.pos_import_can_access(%L::uuid, %L::uuid)', v_biz, v_la));
  PERFORM public.zz_check('can_access: branch-A user at a branch-A location is true', v_t = 'true', COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_a, 'authenticated', format('SELECT public.pos_import_can_access(%L::uuid, %L::uuid)', v_biz, v_lb));
  PERFORM public.zz_check('can_access: branch-A user at a branch-B location is false', v_t = 'false', COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_a, 'authenticated', format('SELECT public.pos_import_can_access(%L::uuid, %L::uuid)', v_biz, v_l0));
  PERFORM public.zz_check('can_access: branch-A user at a no-branch location is false', v_t = 'false', COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_all, 'authenticated', format('SELECT public.pos_import_can_access(%L::uuid, %L::uuid)', v_biz, v_l0));
  PERFORM public.zz_check('can_access: business-wide user at a no-branch location is true', v_t = 'true', COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_none, 'authenticated', format('SELECT public.pos_import_can_access(%L::uuid, %L::uuid)', v_biz, v_la));
  PERFORM public.zz_check('can_access: user with no role is false', v_t = 'false', COALESCE(v_t, 'null'));
  v_t := public.zz_val(u_all, 'authenticated', format('SELECT public.pos_import_can_access(NULL::uuid, %L::uuid)', v_la));
  PERFORM public.zz_check('can_access: NULL business is false', v_t = 'false', COALESCE(v_t, 'null'));
  PERFORM public.zz_expect('service_role cannot call can_access', NULL, 'service_role',
    format('SELECT public.pos_import_can_access(%L::uuid, %L::uuid)', v_biz, v_la),
    '42501:permission denied for function pos_import_can_access');
  PERFORM public.zz_expect('authenticated cannot call require_user directly', u_all, 'authenticated',
    format('SELECT public.pos_import_require_user(%L::uuid, NULL::uuid)', v_biz),
    '42501:permission denied for function pos_import_require_user');

  SELECT count(*) FILTER (WHERE ok), count(*) INTO v_pass, v_total FROM _proof;
  SELECT string_agg(format('%s %s | %s | %s', CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END, lpad(n::text, 4), name, left(COALESCE(detail, ''), 200)), E'\n' ORDER BY n)
    INTO v_txt FROM _proof;
  RAISE EXCEPTION 'PROOF 289: % of % passed (everything rolled back)%', v_pass, v_total, chr(10) || v_txt;
END
$proof$;