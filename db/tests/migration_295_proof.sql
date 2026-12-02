-- db/tests/migration_295_proof.sql
-- Self-contained proof for migration 295 (pos_import_commit_chunk pending-row guard).
-- Placeholders only. No real IDs. All fixture IDs generated with gen_random_uuid().
-- All fixtures created inside this transaction and rolled back.
-- Run as postgres after forward 289+290+295 and verifications on a throwaway DB with required schema.
-- Expected: ends with intentional exception "PROOF 295: N of N passed (everything rolled back)".
--
-- Required cases:
--   1) pending row blocks commit with hint pos_import_pending_rows
--   2) batch with only valid, warning, draft_incomplete and error rows still commits
--   3) repeated commit still returns already_committed
--   4) fingerprint is NOT written when the guard fires

DO $proof$
DECLARE
  v_pass int := 0; v_total int := 0;
  v_biz uuid := gen_random_uuid();
  v_org uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_u uuid := gen_random_uuid();
  v_br uuid := gen_random_uuid();
  v_loc uuid := gen_random_uuid();
  v_role uuid := gen_random_uuid();
  v_sm uuid := gen_random_uuid();
  v_batch uuid;
  v_t text;
  v_j jsonb;
  v_c bigint;
  v_inv_key text;
BEGIN
  IF to_regprocedure('public.pos_import_commit_chunk(uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'PROOF 295 SETUP ABORT: pos_import_commit_chunk missing';
  END IF;

  CREATE TEMP TABLE _proof295 (n numeric, name text, ok boolean, detail text) ON COMMIT DROP;

  EXECUTE $f$
  CREATE FUNCTION public.zz295_check(p_name text, p_ok boolean, p_detail text) RETURNS void
  LANGUAGE plpgsql AS $b$
  BEGIN
    INSERT INTO _proof295 VALUES ((SELECT count(*)+1 FROM _proof295), p_name, COALESCE(p_ok,false), left(COALESCE(p_detail,''),1000));
  END $b$ $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz295_try(p_uid uuid, p_role text, p_sql text) RETURNS text
  LANGUAGE plpgsql AS $b$
  DECLARE v_hint text; v_out text := 'OK';
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid::text,''), true);
    PERFORM set_config('request.jwt.claim.role', p_role, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    BEGIN EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
      v_out := SQLSTATE || ':' || COALESCE(NULLIF(v_hint,''), SQLERRM);
    END;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims','',true);
    PERFORM set_config('request.jwt.claim.sub','',true);
    PERFORM set_config('request.jwt.claim.role','',true);
    RETURN v_out;
  END $b$ $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz295_val(p_uid uuid, p_role text, p_sql text) RETURNS text
  LANGUAGE plpgsql AS $b$
  DECLARE v_hint text; v_out text;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid::text,''), true);
    PERFORM set_config('request.jwt.claim.role', p_role, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    BEGIN EXECUTE p_sql INTO v_out;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
      v_out := 'ERR:' || SQLSTATE || ':' || COALESCE(NULLIF(v_hint,''), SQLERRM);
    END;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims','',true);
    PERFORM set_config('request.jwt.claim.sub','',true);
    PERFORM set_config('request.jwt.claim.role','',true);
    RETURN v_out;
  END $b$ $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz295_mkbatch(p_biz uuid, p_br uuid, p_loc uuid, p_user uuid, p_sha text) RETURNS uuid
  LANGUAGE plpgsql AS $b$
  DECLARE v_id uuid := gen_random_uuid(); v_cur text;
  BEGIN
    SELECT currency INTO v_cur FROM public.pos_settings WHERE business_id=p_biz;
    INSERT INTO public.pos_import_batches (id,business_id,branch_id,location_id,created_by,source_filename,file_sha256,file_size_bytes,status,currency,options,summary,expires_at)
    VALUES (v_id,p_biz,p_br,p_loc,p_user,'zz295.csv',p_sha,100,'validated',COALESCE(v_cur,'USD'),'{}'::jsonb,'{}'::jsonb,now()+interval '30 days');
    RETURN v_id;
  END $b$ $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz295_mkrow(p_batch uuid, p_biz uuid, p_n int, p_norm jsonb, p_status text) RETURNS uuid
  LANGUAGE plpgsql AS $b$
  DECLARE v_id uuid := gen_random_uuid();
  BEGIN
    INSERT INTO public.pos_import_rows (id,batch_id,business_id,row_number,raw,normalized,status)
    VALUES (v_id,p_batch,p_biz,p_n,'{}'::jsonb,p_norm,p_status);
    RETURN v_id;
  END $b$ $f$;

  v_inv_key := (regexp_match(pg_get_functiondef('public.inventory_can_manage(uuid,uuid)'::regprocedure),
                 'staff_has_permission\(\s*[A-Za-z0-9_.]+\s*,\s*''([a-z0-9_.]+)''', 'i'))[1];
  IF v_inv_key IS NULL THEN RAISE EXCEPTION 'PROOF 295 SETUP ABORT: inventory key not found'; END IF;
  INSERT INTO public.staff_permissions (key, description) VALUES (v_inv_key, 'Inventory manage (295 proof)') ON CONFLICT (key) DO NOTHING;

  INSERT INTO auth.users (id,aud,role,email,created_at,updated_at)
  SELECT x,'authenticated','authenticated','zz295-'||left(x::text,8)||'@example.invalid',now(),now()
  FROM unnest(ARRAY[v_owner,v_u]) x;

  INSERT INTO public.organizers (id,user_id,name,slug) VALUES (v_org,v_owner,'ZZ295 Org','zz295-org-'||left(v_org::text,8));
  INSERT INTO public.businesses (id,organizer_id,owner_id,name,slug,description,industry,category,status)
  VALUES (v_biz,v_org,v_owner,'ZZ295 Biz','zz295-biz-'||left(v_biz::text,8),'Proof business description for migration 295','retail','general','active');
  INSERT INTO public.business_branches (id,business_id,label,is_main,status) VALUES (v_br,v_biz,'ZZ295 Main',false,'active');
  INSERT INTO public.inventory_locations (id,business_id,branch_id,name,status) VALUES (v_loc,v_biz,v_br,'ZZ295 Loc','active');
  INSERT INTO public.pos_settings (business_id,currency) VALUES (v_biz,'USD') ON CONFLICT (business_id) DO UPDATE SET currency=EXCLUDED.currency;

  INSERT INTO public.staff_roles (id,business_id,name,role_scope,is_active) VALUES (v_role,v_biz,'ZZ295 All','business',true);
  INSERT INTO public.staff_role_permissions (role_id,permission_id)
  SELECT v_role, sp.id FROM public.staff_permissions sp WHERE sp.key IN ('pos.import.manage', v_inv_key);
  INSERT INTO public.staff_members (id,business_id,full_name,auth_user_id,branch_id,all_branches,status)
  VALUES (v_sm,v_biz,'ZZ295 User',v_u,NULL,true,'active');
  INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active) VALUES (v_sm,v_biz,v_role,true);

  -- Case 1: pending row blocks commit with hint pos_import_pending_rows
  v_batch := public.zz295_mkbatch(v_biz,v_br,v_loc,v_u,encode(sha256('295-pending'::bytea),'hex'));
  PERFORM public.zz295_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"Ok","sku":"295-A","unit":"piece"}'::jsonb,'valid');
  PERFORM public.zz295_mkrow(v_batch,v_biz,2,'{"row_kind":"inventory_item","name":"Pending","sku":"295-B","unit":"piece"}'::jsonb,'pending');
  v_t := public.zz295_try(v_u,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz295_check('pending row blocks commit', left(v_t,length('23514:pos_import_pending_rows'))='23514:pos_import_pending_rows', v_t);
  PERFORM public.zz295_check('batch not committed after pending guard', (SELECT status FROM public.pos_import_batches WHERE id=v_batch) <> 'committed', (SELECT status FROM public.pos_import_batches WHERE id=v_batch));

  -- Case 4: fingerprint is NOT written when the guard fires
  v_c := (SELECT count(*) FROM public.pos_import_committed_files WHERE batch_id=v_batch OR (business_id=v_biz AND file_sha256=encode(sha256('295-pending'::bytea),'hex')));
  PERFORM public.zz295_check('fingerprint not written when pending guard fires', v_c=0, 'count='||v_c::text);

  -- Case 2: batch with only valid, warning, draft_incomplete and error rows still commits
  v_batch := public.zz295_mkbatch(v_biz,v_br,v_loc,v_u,encode(sha256('295-mixed'::bytea),'hex'));
  PERFORM public.zz295_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"Valid","sku":"295-V","unit":"piece"}'::jsonb,'valid');
  PERFORM public.zz295_mkrow(v_batch,v_biz,2,'{"row_kind":"inventory_item","name":"Warn","sku":"295-W","unit":"piece"}'::jsonb,'warning');
  PERFORM public.zz295_mkrow(v_batch,v_biz,3,'{"row_kind":"inventory_item","name":"Draft","sku":"295-D","unit":"piece"}'::jsonb,'draft_incomplete');
  PERFORM public.zz295_mkrow(v_batch,v_biz,4,'{"row_kind":"inventory_item","name":"Err","sku":"295-E","unit":"piece"}'::jsonb,'error');
  v_t := public.zz295_val(v_u,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz295_check('mixed valid/warning/draft_incomplete/error commits', v_t NOT LIKE 'ERR:%' AND (position('"status":"committed"' in v_t)>0 OR position('"status": "committed"' in v_t)>0), v_t);
  PERFORM public.zz295_check('fingerprint written on successful commit', EXISTS (SELECT 1 FROM public.pos_import_committed_files WHERE batch_id=v_batch), 'ok');

  -- Case 3: repeated commit still returns already_committed
  v_t := public.zz295_val(v_u,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz295_check('repeated commit returns already_committed', v_t NOT LIKE 'ERR:%' AND (position('"already_committed":true' in v_t)>0 OR position('"already_committed": true' in v_t)>0), v_t);

  SELECT count(*) FILTER (WHERE ok), count(*) INTO v_pass, v_total FROM _proof295;
  IF v_pass <> v_total THEN
    RAISE EXCEPTION 'PROOF 295 FAILED: % of % passed. Details: %', v_pass, v_total,
      (SELECT string_agg(format('[%s] %s: %s', n, name, detail), E'\n') FROM (SELECT * FROM _proof295 WHERE NOT ok ORDER BY n) x);
  END IF;

  RAISE EXCEPTION 'PROOF 295: % of % passed (everything rolled back)', v_pass, v_total;
END
$proof$;
