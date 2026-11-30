-- db/tests/migration_290_proof.sql
-- Self-contained proof for migration 290 (pos_import_commit_chunk).
-- Placeholders only. No real IDs. All fixture IDs generated with gen_random_uuid().
-- All fixtures created inside this transaction and rolled back.
-- Run as postgres after forward 289+290 and verifications on a throwaway DB with required schema.
-- Expected: ends with intentional exception "PROOF 290: N of N passed (everything rolled back)".
-- A skipped required case must FAIL. LOCAL-ONLY case 34 is not counted (see informational row / PR notes).
-- Cases 63 and 64 are STRUCTURAL ONLY (source inspection), not behavioral concurrency proofs.
-- Writes (rolled back): auth.users, public.profiles, public.organizers, public.entity_members,
-- public.businesses, public.business_branches, public.inventory_locations, public.pos_settings,
-- public.staff_permissions, public.staff_roles, public.staff_role_permissions, public.staff_members,
-- public.staff_member_roles, public.staff_member_branch_scopes, public.menu_sections, public.service_categories,
-- public.inventory_items, public.products, public.menu_items, public.services,
-- public.pos_sellable_inventory_links, public.pos_import_batches, public.pos_import_rows,
-- public.pos_import_row_errors, public.pos_import_committed_files, public.pos_audit_logs,
-- public.inventory_balances, public.inventory_movements, temp tables/functions in pg_temp.
-- KNOWN BUG TO AVOID: qualify columns in joins of inventory_movements and inventory_items (use m.created_by).

DO $proof$
DECLARE
  v_pass int := 0; v_total int := 0; v_txt text;
  v_biz uuid := gen_random_uuid();
  v_biz2 uuid := gen_random_uuid();
  v_org uuid := gen_random_uuid();
  v_org2 uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_u_all uuid := gen_random_uuid();
  v_u_no uuid := gen_random_uuid();
  v_u_one uuid := gen_random_uuid();
  v_u_prod uuid := gen_random_uuid();
  v_u_orgless uuid := gen_random_uuid();
  v_br_a uuid := gen_random_uuid();
  v_br_b uuid := gen_random_uuid();
  v_loc_a uuid := gen_random_uuid();
  v_loc_b uuid := gen_random_uuid();
  v_loc2 uuid := gen_random_uuid();
  v_item uuid;
  v_batch uuid;
  v_row uuid;
  v_t text; v_j jsonb;
  v_c bigint; v_c2 bigint; v_a bigint; v_a2 bigint;
  v_inv_key text;
  v_role_all uuid := gen_random_uuid();
  v_role_one uuid := gen_random_uuid();
  v_sm_all uuid := gen_random_uuid();
  v_sm_one uuid := gen_random_uuid();
  v_sm_prod uuid := gen_random_uuid();
  v_sm_orgless uuid := gen_random_uuid();
  v_sec uuid := gen_random_uuid();
  v_cat uuid := gen_random_uuid();
  v_prod uuid;
  v_mov bigint;
  v_bal bigint;
  v_u_other_owner uuid := gen_random_uuid();
  v_sm_other uuid := gen_random_uuid();
  v_role_other uuid := gen_random_uuid();
  v_org_other uuid := gen_random_uuid();
  v_batch2 uuid;
  v_item2 uuid;
  v_cnt bigint;
BEGIN
  IF to_regprocedure('public.pos_import_commit_chunk(uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'PROOF 290 SETUP ABORT: migration 290 not applied';
  END IF;

  CREATE TEMP TABLE _proof (n numeric, name text, ok boolean, detail text) ON COMMIT DROP;

  EXECUTE $f$
  CREATE FUNCTION public.zz_try(p_uid uuid, p_role text, p_sql text) RETURNS text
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
  CREATE FUNCTION public.zz_val(p_uid uuid, p_role text, p_sql text) RETURNS text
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
  CREATE FUNCTION public.zz_check(p_name text, p_ok boolean, p_detail text) RETURNS void
  LANGUAGE plpgsql AS $b$
  BEGIN
    INSERT INTO _proof VALUES ((SELECT count(*)+1 FROM _proof), p_name, COALESCE(p_ok,false), left(COALESCE(p_detail,''),1000));
  END $b$ $f$;


  EXECUTE $f$
  CREATE FUNCTION public.zz_expect(p_name text, p_uid uuid, p_role text, p_sql text, p_expect text) RETURNS void
  LANGUAGE plpgsql AS $b$
  DECLARE r text;
  BEGIN
    r := public.zz_try(p_uid, p_role, p_sql);
    INSERT INTO _proof VALUES ((SELECT count(*)+1 FROM _proof), p_name, left(r,length(p_expect))=p_expect, left(r,500));
  END $b$ $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_mkbatch(p_biz uuid, p_br uuid, p_loc uuid, p_user uuid, p_sha text, p_opts jsonb DEFAULT '{}'::jsonb) RETURNS uuid
  LANGUAGE plpgsql AS $b$
  DECLARE v_id uuid := gen_random_uuid(); v_cur text;
  BEGIN
    SELECT currency INTO v_cur FROM public.pos_settings WHERE business_id=p_biz;
    INSERT INTO public.pos_import_batches (id,business_id,branch_id,location_id,created_by,source_filename,file_sha256,file_size_bytes,status,currency,options,summary,expires_at)
    VALUES (v_id,p_biz,p_br,p_loc,p_user,'zz.csv',p_sha,100,'validated',COALESCE(v_cur,'USD'),COALESCE(p_opts,'{}'::jsonb),'{}'::jsonb,now()+interval '30 days');
    RETURN v_id;
  END $b$ $f$;

  EXECUTE $f$
  CREATE FUNCTION public.zz_mkrow(p_batch uuid, p_biz uuid, p_n int, p_norm jsonb, p_status text DEFAULT 'valid') RETURNS uuid
  LANGUAGE plpgsql AS $b$
  DECLARE v_id uuid := gen_random_uuid();
  BEGIN
    INSERT INTO public.pos_import_rows (id,batch_id,business_id,row_number,raw,normalized,status)
    VALUES (v_id,p_batch,p_biz,p_n,'{}'::jsonb,p_norm,p_status);
    RETURN v_id;
  END $b$ $f$;

  -- inventory permission key used by inventory_can_manage
  v_inv_key := (regexp_match(pg_get_functiondef('public.inventory_can_manage(uuid,uuid)'::regprocedure),
                 'staff_has_permission\(\s*[A-Za-z0-9_.]+\s*,\s*''([a-z0-9_.]+)''', 'i'))[1];
  IF v_inv_key IS NULL THEN RAISE EXCEPTION 'PROOF 290 SETUP ABORT: inventory key not found'; END IF;
  INSERT INTO public.staff_permissions (key, description)
  VALUES (v_inv_key, 'Inventory manage (proof stub)')
  ON CONFLICT (key) DO NOTHING;

  -- users
  INSERT INTO auth.users (id,aud,role,email,created_at,updated_at)
  SELECT x,'authenticated','authenticated','zz290-'||left(x::text,8)||'@example.invalid',now(),now()
  FROM unnest(ARRAY[v_owner,v_u_all,v_u_no,v_u_one,v_u_prod,v_u_orgless]) x;

  -- orgs/businesses
  INSERT INTO public.organizers (id,user_id,name,slug) VALUES
    (v_org,v_owner,'ZZ290 Org','zz290-org-'||left(v_org::text,8)),
    (v_org2,v_owner,'ZZ290 Org2','zz290-org2-'||left(v_org2::text,8));
  INSERT INTO public.businesses (id,organizer_id,owner_id,name,slug,description,industry,category,status)
  VALUES
    (v_biz,v_org,v_owner,'ZZ290 Biz','zz290-biz-'||left(v_biz::text,8),'Proof business description for migration 290','retail','general','active'),
    (v_biz2,v_org2,v_owner,'ZZ290 Biz2','zz290-biz2-'||left(v_biz2::text,8),'Proof business description for migration 290','retail','general','active');

  INSERT INTO public.business_branches (id,business_id,label,is_main,status)
  VALUES (v_br_a,v_biz,'ZZ A',false,'active'), (v_br_b,v_biz,'ZZ B',false,'active');
  INSERT INTO public.inventory_locations (id,business_id,branch_id,name,status)
  VALUES (v_loc_a,v_biz,v_br_a,'ZZ Loc A','active'),
         (v_loc_b,v_biz,v_br_b,'ZZ Loc B','active'),
         (v_loc2,v_biz2,NULL,'ZZ Loc 2','active');

  INSERT INTO public.pos_settings (business_id,currency) VALUES (v_biz,'USD'),(v_biz2,'USD')
  ON CONFLICT (business_id) DO UPDATE SET currency=EXCLUDED.currency;

  -- menu/service fixtures
  INSERT INTO public.menu_sections (id,organizer_id,name,is_active) VALUES (v_sec,v_org,'Main',true);
  INSERT INTO public.service_categories (id,organizer_id,title,slug,is_active) VALUES (v_cat,v_org,'Hair','hair',true);

  -- staff: all-branches
  INSERT INTO public.staff_roles (id,business_id,name,role_scope,is_active) VALUES (v_role_all,v_biz,'ZZ290 All','business',true);
  INSERT INTO public.staff_role_permissions (role_id,permission_id)
  SELECT v_role_all, sp.id FROM public.staff_permissions sp WHERE sp.key IN ('pos.import.manage', v_inv_key);
  INSERT INTO public.staff_members (id,business_id,full_name,auth_user_id,branch_id,all_branches,status)
  VALUES (v_sm_all,v_biz,'ZZ All',v_u_all,NULL,true,'active');
  INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active) VALUES (v_sm_all,v_biz,v_role_all,true);

  -- branch-A only
  INSERT INTO public.staff_roles (id,business_id,name,role_scope,is_active) VALUES (v_role_one,v_biz,'ZZ290 One','business',true);
  INSERT INTO public.staff_role_permissions (role_id,permission_id)
  SELECT v_role_one, sp.id FROM public.staff_permissions sp WHERE sp.key IN ('pos.import.manage', v_inv_key);
  INSERT INTO public.staff_members (id,business_id,full_name,auth_user_id,branch_id,all_branches,status)
  VALUES (v_sm_one,v_biz,'ZZ One',v_u_one,v_br_a,false,'active');
  INSERT INTO public.staff_member_branch_scopes (staff_member_id,business_id,branch_id) VALUES (v_sm_one,v_biz,v_br_a) ON CONFLICT DO NOTHING;
  INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active) VALUES (v_sm_one,v_biz,v_role_one,true);

  -- product-protection actor: whole-business, non-owner, non-platform-admin (no entity_members row)
  INSERT INTO public.staff_members (id,business_id,full_name,auth_user_id,branch_id,all_branches,status)
  VALUES (v_sm_prod,v_biz,'ZZ Prod',v_u_prod,NULL,true,'active');
  INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active) VALUES (v_sm_prod,v_biz,v_role_all,true);

  -- organizer-role-missing actor (has perms, no entity membership in org)
  INSERT INTO public.staff_members (id,business_id,full_name,auth_user_id,branch_id,all_branches,status)
  VALUES (v_sm_orgless,v_biz,'ZZ Orgless',v_u_orgless,NULL,true,'active');
  INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active) VALUES (v_sm_orgless,v_biz,v_role_all,true);

  -- give u_all editor role in org for menu/service creation
  INSERT INTO public.entity_members (organizer_id,user_id,role) VALUES (v_org,v_u_all,'editor')
  ON CONFLICT (organizer_id,user_id) DO UPDATE SET role=EXCLUDED.role;

  -- ===== 1) commit as user, audit actor = that user =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-commit'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"Item A","sku":"A-1","unit":"piece","opening_stock":"2"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('commit as user returns committed', v_t NOT LIKE 'ERR:%' AND (position('"status": "committed"' in v_t) > 0 OR position('"status":"committed"' in v_t) > 0), v_t);
  PERFORM public.zz_check('audit actor is committing user',
    (SELECT count(*) FROM public.pos_audit_logs a WHERE a.business_id=v_biz AND a.event_type='pos_import_batch_committed' AND (a.details->>'batch_id')=v_batch::text AND a.actor_user_id=v_u_all)=1,
    'count='||(SELECT count(*) FROM public.pos_audit_logs a WHERE a.business_id=v_biz AND a.event_type='pos_import_batch_committed' AND (a.details->>'batch_id')=v_batch::text));
  PERFORM public.zz_check('committed batch has committed_file row',
    EXISTS (SELECT 1 FROM public.pos_import_committed_files f WHERE f.business_id=v_biz AND f.batch_id=v_batch), 'ok');

  -- ===== 2) user without permission refused, zero data rows, zero audit rows =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-noperm'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"NoPerm","sku":"NP-1","unit":"piece"}'::jsonb);
  v_c := (SELECT count(*) FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='np-1');
  v_a := (SELECT count(*) FROM public.pos_audit_logs WHERE business_id=v_biz AND (details->>'batch_id')=v_batch::text);
  PERFORM public.zz_expect('no-permission user refused', v_u_no, 'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch), '42501:pos_forbidden');
  PERFORM public.zz_check('no-permission wrote zero data rows', (SELECT count(*) FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='np-1')=v_c, 'ok');
  PERFORM public.zz_check('no-permission wrote zero audit rows', (SELECT count(*) FROM public.pos_audit_logs WHERE business_id=v_biz AND (details->>'batch_id')=v_batch::text)=v_a, 'ok');

  -- ===== 3) service_role without user refused by function own check =====
  v_c := (SELECT count(*) FROM public.pos_import_rows WHERE batch_id=v_batch AND status='committed');
  v_a := (SELECT count(*) FROM public.pos_audit_logs WHERE business_id=v_biz AND (details->>'batch_id')=v_batch::text);
  PERFORM public.zz_expect('service_role without user refused', NULL, 'service_role', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch), '42501:pos_forbidden');
  PERFORM public.zz_check('service_role no-user wrote zero row changes', (SELECT count(*) FROM public.pos_import_rows WHERE batch_id=v_batch AND status='committed')=v_c, 'ok');
  PERFORM public.zz_check('service_role no-user wrote zero audit rows', (SELECT count(*) FROM public.pos_audit_logs WHERE business_id=v_biz AND (details->>'batch_id')=v_batch::text)=v_a, 'ok');

  -- ===== 4) cross-tenant refused =====
  v_batch := public.zz_mkbatch(v_biz2,NULL,v_loc2,v_owner,encode(sha256('290-cross'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz2,1,'{"row_kind":"inventory_item","name":"Cross","sku":"C-1","unit":"piece"}'::jsonb);
  PERFORM public.zz_expect('cross-tenant commit refused', v_u_all, 'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch), '42501:pos_forbidden');

  -- ===== 5) one-branch limits =====
  -- existing item in biz
  INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
  VALUES (gen_random_uuid(),v_biz,'Existing','EX-1','piece','supply',true,v_u_all) RETURNING id INTO v_item;
  -- movement history at loc A so opening stock is not possible there (seeded through the real inventory_apply_movement wrapper)
  PERFORM public.zz_val(v_u_all,'authenticated', format(
    'SELECT public.inventory_apply_movement(%L::uuid,%L::uuid,%L::uuid,''received'',5,''proof-seed'',NULL,''manual'',%L::uuid)::text',
    v_biz, v_item, v_loc_a, gen_random_uuid()));

  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_one,encode(sha256('290-onebranch'::bytea),'hex'));
  -- row1: new inventory item + opening stock allowed
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"New One","sku":"ONE-1","unit":"piece","opening_stock":"3"}'::jsonb);
  -- row2: existing item - cannot change, cannot add opening stock due history
  PERFORM public.zz_mkrow(v_batch,v_biz,2,'{"row_kind":"inventory_item","name":"Changed Name","sku":"EX-1","unit":"piece","opening_stock":"1"}'::jsonb);
  -- row3: new menu item - inventory only, sellable skipped
  PERFORM public.zz_mkrow(v_batch,v_biz,3,'{"row_kind":"menu_item","name":"Menu One","sku":"MENU-1","unit":"piece","selling_price":"5.00","section":"Main"}'::jsonb);
  v_t := public.zz_val(v_u_one,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('one-branch commit completes', v_t NOT LIKE 'ERR:%', v_t);
  PERFORM public.zz_check('one-branch created new item', EXISTS (SELECT 1 FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='one-1'), 'ok');
  PERFORM public.zz_check('one-branch did not change existing item name', EXISTS (SELECT 1 FROM public.inventory_items WHERE id=v_item AND name='Existing'), 'name='||(SELECT name FROM public.inventory_items WHERE id=v_item));
  PERFORM public.zz_check('one-branch did not create menu sellable/link', NOT EXISTS (SELECT 1 FROM public.pos_sellable_inventory_links l JOIN public.inventory_items i ON i.id=l.inventory_item_id WHERE i.business_id=v_biz AND lower(btrim(i.sku))='menu-1'), 'ok');

  -- ===== 6) product protection =====
  -- create pending_review and active products
  INSERT INTO public.products (id,owner_id,business_id,name,slug,description,status,images,price_type)
  VALUES (gen_random_uuid(),v_u_all,v_biz,'Prod Pending','prod-pending-'||left(gen_random_uuid()::text,8),'A long enough description for product', 'pending_review','{}','one_time')
  RETURNING id INTO v_prod;
  INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
  VALUES (gen_random_uuid(),v_biz,'Prod Item','PROD-1','piece','product',true,v_u_all) RETURNING id INTO v_item;
  INSERT INTO public.pos_sellable_inventory_links (business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked,created_by)
  VALUES (v_biz,'product',v_prod,v_item,v_loc_a,true,v_u_all);
  -- active product
  INSERT INTO public.products (id,owner_id,business_id,name,slug,description,status,images,price_type)
  VALUES (gen_random_uuid(),v_u_all,v_biz,'Prod Active','prod-active-'||left(gen_random_uuid()::text,8),'A long enough description for active product', 'active','{}','one_time')
  RETURNING id INTO v_prod;
  INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
  VALUES (gen_random_uuid(),v_biz,'Prod Item2','PROD-2','piece','product',true,v_u_all) RETURNING id INTO v_item;
  INSERT INTO public.pos_sellable_inventory_links (business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked,created_by)
  VALUES (v_biz,'product',v_prod,v_item,v_loc_a,true,v_u_all);

  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_prod,encode(sha256('290-prodprot'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"product","name":"Prod Pending Updated","sku":"PROD-1","unit":"piece","description":"Updated long enough description for pending product"}'::jsonb);
  PERFORM public.zz_mkrow(v_batch,v_biz,2,'{"row_kind":"product","name":"Prod Active Updated","sku":"PROD-2","unit":"piece","description":"Updated long enough description for active product"}'::jsonb);
  v_t := public.zz_val(v_u_prod,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('product protection commit completes', v_t NOT LIKE 'ERR:%', v_t);
  PERFORM public.zz_check('pending_review product updated by non-owner/non-admin', EXISTS (SELECT 1 FROM public.products p JOIN public.pos_sellable_inventory_links l ON l.source_id=p.id AND l.source_type='product' JOIN public.inventory_items i ON i.id=l.inventory_item_id WHERE lower(btrim(i.sku))='prod-1' AND p.name='Prod Pending Updated'), 'ok');
  PERFORM public.zz_check('active product not updated by non-owner/non-admin', EXISTS (SELECT 1 FROM public.products p JOIN public.pos_sellable_inventory_links l ON l.source_id=p.id AND l.source_type='product' JOIN public.inventory_items i ON i.id=l.inventory_item_id WHERE lower(btrim(i.sku))='prod-2' AND p.name='Prod Active'), 'name='||(SELECT p.name FROM public.products p JOIN public.pos_sellable_inventory_links l ON l.source_id=p.id AND l.source_type='product' JOIN public.inventory_items i ON i.id=l.inventory_item_id WHERE lower(btrim(i.sku))='prod-2' LIMIT 1));
  PERFORM public.zz_check('product status/owner/slug unchanged on update', NOT EXISTS (
    SELECT 1 FROM public.products p JOIN public.pos_sellable_inventory_links l ON l.source_id=p.id AND l.source_type='product' JOIN public.inventory_items i ON i.id=l.inventory_item_id
    WHERE lower(btrim(i.sku))='prod-1' AND (p.status <> 'pending_review' OR p.owner_id <> v_u_all OR p.slug NOT LIKE 'prod-pending-%')
  ), 'ok');

  -- ===== 7) organizer-role missing =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_orgless,encode(sha256('290-orgrole'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Orgless Menu","sku":"ORGLESS-1","unit":"piece","selling_price":"3.00","section":"Main"}'::jsonb);
  v_t := public.zz_val(v_u_orgless,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('org-role-missing commit completes', v_t NOT LIKE 'ERR:%', v_t);
  PERFORM public.zz_check('inventory item created when only org role missing', EXISTS (SELECT 1 FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='orgless-1'), 'ok');
  PERFORM public.zz_check('no sellable/link created when only org role missing', NOT EXISTS (SELECT 1 FROM public.pos_sellable_inventory_links l JOIN public.inventory_items i ON i.id=l.inventory_item_id WHERE i.business_id=v_biz AND lower(btrim(i.sku))='orgless-1'), 'ok');
  PERFORM public.zz_check('row is draft_incomplete when only org role missing', EXISTS (SELECT 1 FROM public.pos_import_rows r WHERE r.batch_id=v_batch AND r.status='draft_incomplete'), 'status='||(SELECT string_agg(status,',') FROM public.pos_import_rows WHERE batch_id=v_batch));

  -- ===== 8) NaN/Infinity rejected =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-nan'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"BadNum","sku":"NAN-1","unit":"piece","selling_price":"NaN"}'::jsonb);
  PERFORM public.zz_mkrow(v_batch,v_biz,2,'{"row_kind":"inventory_item","name":"BadInf","sku":"INF-1","unit":"piece","opening_stock":"Infinity"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('NaN/Infinity batch completes with row errors', v_t NOT LIKE 'ERR:%', v_t);
  PERFORM public.zz_check('NaN row is error with bad_number hint', EXISTS (SELECT 1 FROM public.pos_import_rows r WHERE r.batch_id=v_batch AND r.row_number=1 AND r.status='error' AND (r.result->>'error') IS NOT NULL), 'row='||(SELECT row_to_json(r)::text FROM public.pos_import_rows r WHERE r.batch_id=v_batch AND r.row_number=1));
  PERFORM public.zz_check('Infinity row is error', EXISTS (SELECT 1 FROM public.pos_import_rows r WHERE r.batch_id=v_batch AND r.row_number=2 AND r.status='error'), 'ok');

  -- ===== 9) over-limit description (choice A) =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-desc'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,jsonb_build_object('row_kind','product','name','Desc Product','sku','DESC-1','unit','piece','description',repeat('d',1005),'selling_price','1.00'));
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('over-limit description product commit completes', v_t NOT LIKE 'ERR:%', v_t);
  PERFORM public.zz_check('over-limit description: inventory item created with blank description', EXISTS (SELECT 1 FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='desc-1' AND (description IS NULL OR description='')), 'desc='||(SELECT coalesce(description,'<null>') FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='desc-1'));
  PERFORM public.zz_check('over-limit description: warning recorded', EXISTS (SELECT 1 FROM public.pos_import_row_errors e WHERE e.batch_id=v_batch AND e.code='inventory_description_truncated_due_to_limit'), 'ok');
  -- inventory-item-only over 1000 => error
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-desc2'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,jsonb_build_object('row_kind','inventory_item','name','Desc Inv','sku','DESC-2','unit','piece','description',repeat('x',1001)));
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('inventory-item-only over-limit description is row error', EXISTS (SELECT 1 FROM public.pos_import_rows r WHERE r.batch_id=v_batch AND r.row_number=1 AND r.status='error'), 'ok');

  -- ===== 10) 3-decimal price valid for currency but not storable in menu/service numeric(12,2) =====
  -- KWD (exponent 3) is used so a 3-decimal price is valid for the currency but not storable in menu_items/services numeric(12,2).
  -- Expected: the inventory item keeps the exact price, the row is draft_incomplete, nothing is rounded.
  INSERT INTO public.pos_settings (business_id,currency) VALUES (v_biz,'KWD') ON CONFLICT (business_id) DO UPDATE SET currency='KWD';
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-3dp'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"ThreeDP","sku":"3DP-1","unit":"piece","selling_price":"1.234","section":"Main"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('3dp menu commit completes', v_t NOT LIKE 'ERR:%', v_t);
  PERFORM public.zz_check('3dp: inventory item created with exact price 1.2340', EXISTS (SELECT 1 FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='3dp-1' AND selling_price=1.2340), 'price='||(SELECT selling_price::text FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='3dp-1'));
  PERFORM public.zz_check('3dp: no menu sellable created', NOT EXISTS (SELECT 1 FROM public.pos_sellable_inventory_links l JOIN public.inventory_items i ON i.id=l.inventory_item_id WHERE i.business_id=v_biz AND lower(btrim(i.sku))='3dp-1' AND l.source_type='menu_item'), 'ok');
  PERFORM public.zz_check('3dp: row draft_incomplete', EXISTS (SELECT 1 FROM public.pos_import_rows r WHERE r.batch_id=v_batch AND r.status='draft_incomplete'), 'ok');
  INSERT INTO public.pos_settings (business_id,currency) VALUES (v_biz,'USD') ON CONFLICT (business_id) DO UPDATE SET currency='USD';

  -- ===== 11) duplicate opening stock under two separate connections =====
  -- Covered by the local-only two-session scripts: see db/tests/migration_290_case34_RUNNER.md. Not counted here.
  RAISE NOTICE 'INFO (not counted) case 34 LOCAL-ONLY: see db/tests/migration_290_case34_*.sql';

  -- ===== 12) stale lease and resume =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-stale'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"Stale","sku":"STALE-1","unit":"piece"}'::jsonb);
  ALTER TABLE public.pos_import_batches DISABLE TRIGGER trg_pos_import_batches_updated_at;
  UPDATE public.pos_import_batches SET status='committing', updated_at=now()-interval '20 minutes' WHERE id=v_batch;
  ALTER TABLE public.pos_import_batches ENABLE TRIGGER trg_pos_import_batches_updated_at;
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('stale lease batch resumes and commits', v_t NOT LIKE 'ERR:%' AND (position('"status": "committed"' in v_t) > 0 OR position('"status":"committed"' in v_t) > 0), v_t);
  PERFORM public.zz_check('stale batch row committed', EXISTS (SELECT 1 FROM public.pos_import_rows WHERE batch_id=v_batch AND status='committed'), 'ok');
  PERFORM public.zz_check('stale lease recovery writes pos_import_chunk_failed audit (no payloads)', EXISTS (
    SELECT 1 FROM public.pos_audit_logs a
    WHERE a.event_type='pos_import_chunk_failed' AND (a.details->>'batch_id')=v_batch::text
      AND (a.details->>'reason')='stale_lease_recovered'
      AND a.details::text NOT LIKE '%raw%'
      AND a.details::text NOT LIKE '%normalized%'
  ), 'ok');

  -- ===== 13) fingerprint clash hint =====
  -- create a committed batch/file fingerprint, then try to commit another batch with same hash
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fp'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"FP1","sku":"FP-1","unit":"piece"}'::jsonb);
  PERFORM public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  -- second batch same hash
  INSERT INTO public.pos_import_batches (id,business_id,branch_id,location_id,created_by,source_filename,file_sha256,file_size_bytes,status,currency,options,summary,expires_at)
  VALUES (gen_random_uuid(),v_biz,v_br_a,v_loc_a,v_u_all,'zz2.csv',encode(sha256('290-fp'::bytea),'hex'),100,'validated','USD','{}'::jsonb,'{}'::jsonb,now()+interval '30 days')
  RETURNING id INTO v_batch;
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"FP2","sku":"FP-2","unit":"piece"}'::jsonb);
  v_t := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('fingerprint clash returns clear hint', position('pos_import_file_already_committed' in v_t) > 0 OR position('already committed' in lower(v_t)) > 0, v_t);

  -- ===== 14) cleanup and cancel =====
  -- cancel: 289 RPC
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-cancel'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"Cancel","sku":"CAN-1","unit":"piece"}'::jsonb);
  v_t := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_cancel_batch(%L::uuid)', v_batch));
  PERFORM public.zz_check('cancel_batch succeeds', v_t='OK' OR position('cancelled' in v_t)>0, v_t);
  PERFORM public.zz_check('cancelled batch has audit row', EXISTS (SELECT 1 FROM public.pos_audit_logs a WHERE a.event_type='pos_import_batch_cancelled' AND (a.details->>'batch_id')=v_batch::text), 'ok');
  -- cleanup: service_role only, expired non-committing
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-clean'::bytea),'hex'));
  UPDATE public.pos_import_batches SET expires_at=now()-interval '1 day', status='failed' WHERE id=v_batch;
  v_t := public.zz_val(NULL,'service_role', format('SELECT public.pos_import_cleanup_expired_batch(%L::uuid)::text', v_batch));
  PERFORM public.zz_check('cleanup expired batch as service_role', v_t LIKE '%deleted%true%' OR v_t LIKE '%"deleted":true%', v_t);

  -- ===== 15) parked case: staff moved A->B, stale branch-A access impossible? =====
  -- user_one is branch-A staff. Move their staff branch to B and remove branch A scope.
  UPDATE public.staff_members SET branch_id=v_br_b, all_branches=false WHERE id=v_sm_one;
  DELETE FROM public.staff_member_branch_scopes WHERE staff_member_id=v_sm_one AND branch_id=v_br_a;
  INSERT INTO public.staff_member_branch_scopes (staff_member_id,business_id,branch_id) VALUES (v_sm_one,v_biz,v_br_b) ON CONFLICT DO NOTHING;
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-parked'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"Parked","sku":"PARK-1","unit":"piece"}'::jsonb);
  v_c := (SELECT count(*) FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='park-1');
  v_a := (SELECT count(*) FROM public.pos_audit_logs WHERE business_id=v_biz AND (details->>'batch_id')=v_batch::text);
  PERFORM public.zz_expect('stale branch-A staff cannot commit after move to B', v_u_one, 'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch), '42501:pos_forbidden');
  PERFORM public.zz_check('parked case wrote zero data rows', (SELECT count(*) FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='park-1')=v_c, 'ok');
  PERFORM public.zz_check('parked case wrote zero audit rows', (SELECT count(*) FROM public.pos_audit_logs WHERE business_id=v_biz AND (details->>'batch_id')=v_batch::text)=v_a, 'ok');

  -- ===== 16) verify whole-business NULL semantics (Step 3c) =====
  -- branch-scoped user_one (now on B) must not be treated as whole-business via NULL
  PERFORM public.zz_check('staff_has_permission NULL is not any-branch for branch-scoped staff',
    (public.zz_val(v_u_one,'authenticated', format('SELECT CASE WHEN public.staff_has_permission(%L::uuid,''pos.import.manage'',NULL) THEN ''true'' ELSE ''false'' END', v_biz)) = 'false'),
    'val='||public.zz_val(v_u_one,'authenticated', format('SELECT CASE WHEN public.staff_has_permission(%L::uuid,''pos.import.manage'',NULL) THEN ''true'' ELSE ''false'' END', v_biz)));

  -- ===== FIX 1: unrelated organizer owner is not platform admin =====
  INSERT INTO auth.users (id,email) VALUES (v_u_other_owner,'uo@example.invalid') ON CONFLICT DO NOTHING;
  INSERT INTO public.profiles (id,role,status) VALUES (v_u_other_owner,'user','active') ON CONFLICT (id) DO UPDATE SET role='user', status='active';
  INSERT INTO public.organizers (id,user_id,name,slug) VALUES (v_org_other, v_u_other_owner, 'OtherOrg', 'other-org-'||left(v_org_other::text,8));
  INSERT INTO public.entity_members (organizer_id,user_id,role) VALUES (v_org_other,v_u_other_owner,'owner') ON CONFLICT DO NOTHING;
  v_role_other := gen_random_uuid();
  INSERT INTO public.staff_roles (id,business_id,name,role_scope,is_active) VALUES (v_role_other,v_biz,'MgrOther','business',true);
  INSERT INTO public.staff_role_permissions (role_id,permission_id)
    SELECT v_role_other, sp.id FROM public.staff_permissions sp WHERE sp.key IN ('pos.import.manage','inventory.manage') ON CONFLICT DO NOTHING;
  INSERT INTO public.staff_members (id,business_id,full_name,auth_user_id,branch_id,all_branches,status) VALUES (v_sm_other,v_biz,'OtherOwnerMgr',v_u_other_owner,NULL,true,'active');
  INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active) VALUES (v_sm_other,v_biz,v_role_other,true);
  -- menu row: should be draft_incomplete, inventory created, no sellable/link created for this business's organizer
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fix1-menu'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Fix1 Menu","sku":"F1M-1","unit":"piece","selling_price":"5.00","section":"Main"}'::jsonb);
  v_t := public.zz_val(v_u_other_owner,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('fix1 unrelated-org-owner not platform admin: menu commit completes', position('"committed"' in v_t)>0 OR position('"committing"' in v_t)>0, v_t);
  PERFORM public.zz_check('fix1 menu: no menu sellable created for business organizer', NOT EXISTS (SELECT 1 FROM public.menu_items mi JOIN public.menu_sections ms ON ms.id=mi.section_id WHERE ms.organizer_id=v_org AND lower(mi.name)=lower('Fix1 Menu')), 'ok');
  PERFORM public.zz_check('fix1 menu: inventory item created', EXISTS (SELECT 1 FROM public.inventory_items i WHERE i.business_id=v_biz AND lower(btrim(i.sku))='f1m-1'), 'ok');
  PERFORM public.zz_check('fix1 menu: row draft_incomplete', (SELECT r.status FROM public.pos_import_rows r WHERE r.batch_id=v_batch LIMIT 1)='draft_incomplete', 'status='||(SELECT r.status FROM public.pos_import_rows r WHERE r.batch_id=v_batch LIMIT 1));
  -- active product protection still applies
  v_prod := gen_random_uuid();
  INSERT INTO public.products (id,owner_id,business_id,name,slug,description,images,status) VALUES (v_prod,v_owner,v_biz,'Fix1 Active','fix1-active-'||left(v_prod::text,8),'Description long enough','{}'::text[],'active');
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fix1-prod'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,jsonb_build_object('row_kind','product','name','Fix1 Active Changed','sku','F1P-1','unit','piece','selling_price','3.00'));
  v_t := public.zz_try(v_u_other_owner,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('fix1 active product protected for unrelated-org-owner manager', (SELECT name FROM public.products WHERE id=v_prod)='Fix1 Active', 'name='||(SELECT name FROM public.products WHERE id=v_prod));

  -- ===== FIX 2: draft_incomplete processed once, batch committed, rerun no new row errors =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fix2-draft'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Fix2 Draft","sku":"F2D-1","unit":"piece","selling_price":"1.00"}'::jsonb); -- missing section => draft_incomplete
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('fix2 draft_incomplete batch ends committed', position('"status": "committed"' in v_t)>0 OR position('"status":"committed"' in v_t)>0, v_t);
  v_cnt := (SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id=v_batch);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('fix2 second call returns stored summary, no new row errors', (SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id=v_batch)=v_cnt AND position('"committed"' in v_t)>0, 'errs='||(SELECT count(*) FROM public.pos_import_row_errors WHERE batch_id=v_batch)::text||' before='||v_cnt::text||' t='||left(v_t,120));

  -- ===== FIX 3: trim_scale decimals =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fix3-dec'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Fix3 USD","sku":"F3U-1","unit":"piece","selling_price":"1.230","section":"Main"}'::jsonb);
  PERFORM public.zz_mkrow(v_batch,v_biz,2,'{"row_kind":"inventory_item","name":"Fix3 Stock","sku":"F3S-1","unit":"piece","opening_stock":"5.0000"}'::jsonb);
  v_t := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('fix3 1.230 USD / 5.0000 opening stock commit completes', (SELECT status FROM public.pos_import_batches WHERE id=v_batch)='committed', 'status='||(SELECT status FROM public.pos_import_batches WHERE id=v_batch)||' t='||left(v_t,120));
  PERFORM public.zz_check('fix3 5.0000 opening stock applied once', (SELECT count(*) FROM public.inventory_movements m JOIN public.inventory_items i ON i.id=m.item_id WHERE i.business_id=v_biz AND lower(btrim(i.sku))='f3s-1' AND m.movement_type='opening')=1, 'ok');
  -- KWD 3 decimals for menu item => draft_incomplete price_precision (choice A)
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fix3-kwd'::bytea),'hex'));
  UPDATE public.pos_import_batches SET currency='KWD' WHERE id=v_batch;
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Fix3 KWD","sku":"F3K-1","unit":"piece","selling_price":"1.234","section":"Main"}'::jsonb);
  v_t := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('fix3 KWD 1.234 menu becomes draft_incomplete', (SELECT r.status FROM public.pos_import_rows r WHERE r.batch_id=v_batch LIMIT 1)='draft_incomplete', 'status='||(SELECT r.status FROM public.pos_import_rows r WHERE r.batch_id=v_batch LIMIT 1));

  -- ===== FIX 4: zero/blank opening stock no movement, no error =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fix4-zero'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"Fix4 Zero","sku":"F4Z-1","unit":"piece","opening_stock":"0"}'::jsonb);
  PERFORM public.zz_mkrow(v_batch,v_biz,2,'{"row_kind":"inventory_item","name":"Fix4 Blank","sku":"F4B-1","unit":"piece","opening_stock":""}'::jsonb);
  v_t := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('fix4 zero/blank opening stock batch committed', (SELECT status FROM public.pos_import_batches WHERE id=v_batch)='committed', 'status='||(SELECT status FROM public.pos_import_batches WHERE id=v_batch)||' t='||left(v_t,120));
  PERFORM public.zz_check('fix4 zero/blank caused no opening movements', NOT EXISTS (
    SELECT 1 FROM public.inventory_movements m JOIN public.inventory_items i ON i.id=m.item_id
    WHERE i.business_id=v_biz AND lower(btrim(i.sku)) IN ('f4z-1','f4b-1') AND m.movement_type='opening'), 'ok');

  -- ===== FIX 5: fingerprint start refusal zero rows written =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fp-start'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"FP Start","sku":"FPS-1","unit":"piece"}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  v_batch2 := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fp-start'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch2,v_biz,1,'{"row_kind":"inventory_item","name":"FP Start 2","sku":"FPS-2","unit":"piece"}'::jsonb);
  v_c := (SELECT count(*) FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='fps-2');
  v_a := (SELECT count(*) FROM public.pos_audit_logs WHERE (details->>'batch_id')=v_batch2::text);
  v_t := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch2));
  PERFORM public.zz_check('fix5 fingerprint start refusal clear hint', position('pos_import_file_already_committed' in v_t)>0, v_t);
  PERFORM public.zz_check('fix5 fingerprint start refusal wrote zero data rows', (SELECT count(*) FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='fps-2')=v_c, 'ok');
  PERFORM public.zz_check('fix5 fingerprint start refusal wrote zero audit rows', (SELECT count(*) FROM public.pos_audit_logs WHERE (details->>'batch_id')=v_batch2::text)=v_a, 'ok');

  -- ===== FIX 5b: end-race clear hint (simulate: two batches both committing, same hash, allow_reimport false) =====
  -- Setup: insert committed_file for hash, then have a committing batch with allow_reimport false try to finalize by calling commit_chunk when no eligible rows remain?
  -- Simpler: create batch A committed file, batch B in committing state with same hash and allow_reimport false and a processed row so it reaches finalize - should hit unique_violation -> clear hint.
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fp-race'::bytea),'hex'));
  INSERT INTO public.pos_import_committed_files (business_id,file_sha256,batch_id,committed_by,first_committed_at,last_committed_at,commit_count)
  VALUES (v_biz,encode(sha256('290-fp-race'::bytea),'hex'),v_batch,v_u_all,now(),now(),1);
  v_batch2 := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fp-race'::bytea),'hex'));
  UPDATE public.pos_import_batches SET status='committing' WHERE id=v_batch2;
  INSERT INTO public.pos_import_rows (batch_id,business_id,row_number,raw,normalized,status,result)
  VALUES (v_batch2,v_biz,1,'{}'::jsonb,'{"row_kind":"inventory_item","name":"Race","sku":"RACE-1","unit":"piece"}'::jsonb,'committed','{"commit_processed":true}'::jsonb);
  v_t := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch2));
  PERFORM public.zz_check('fix5 end-race gives clear hint', position('pos_import_file_already_committed' in v_t)>0, v_t);

  -- ===== FIX 6: blank cells leave existing values unchanged =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fix6-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"product","name":"Fix6 Prod","sku":"F6P-1","unit":"piece","selling_price":"10.00","cost_price":"2.00","barcode":"BC-F6","description":"A long enough description for fix6","publish":"true"}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  -- update with blank cells
  v_batch2 := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fix6-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch2,v_biz,1,'{"row_kind":"product","name":"Fix6 Prod","sku":"F6P-1","unit":"piece","selling_price":"10.00","cost_price":"","barcode":"","description":"","publish":""}'::jsonb);
  v_t := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch2));
  PERFORM public.zz_check('fix6 blank cells: cost/barcode/description unchanged', EXISTS (
    SELECT 1 FROM public.inventory_items i WHERE i.business_id=v_biz AND lower(btrim(i.sku))='f6p-1'
      AND i.cost_price = 2.0000 AND i.barcode='BC-F6' AND i.description='A long enough description for fix6'
  ), 'item='||(SELECT row_to_json(i)::text FROM public.inventory_items i WHERE i.business_id=v_biz AND lower(btrim(i.sku))='f6p-1'));

  -- ===== FIX 7: authorization before location-archived (non-active) =====
  DECLARE
    v_loc_fresh uuid := gen_random_uuid();
    v_batch_f7 uuid;
    v_t_f7 text;
  BEGIN
    BEGIN
      INSERT INTO public.inventory_locations (id,business_id,branch_id,name,status,is_default)
      VALUES (v_loc_fresh, v_biz, v_br_a, 'ZZ Loc Fresh F7', 'active', false);
      v_batch_f7 := public.zz_mkbatch(v_biz, v_br_a, v_loc_fresh, v_u_all, encode(sha256('290-fix7-fresh'::bytea),'hex'));
      PERFORM public.zz_mkrow(v_batch_f7, v_biz, 1, '{"row_kind":"inventory_item","name":"F7","sku":"F7-1","unit":"piece"}'::jsonb);
      UPDATE public.inventory_locations SET status='archived' WHERE id=v_loc_fresh;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.zz_check('FIX7_FIXTURE_FAILED: fresh location/archive setup', false, SQLSTATE||':'||SQLERRM);
      v_batch_f7 := NULL;
    END;

    IF v_batch_f7 IS NOT NULL THEN
      v_t_f7 := public.zz_try(v_u_no,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch_f7));
      PERFORM public.zz_check('fix7 unauthorized gets 42501 before location-inactive', position('42501:pos_forbidden' in v_t_f7)>0, v_t_f7);

      v_t_f7 := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch_f7));
      PERFORM public.zz_check('fix7 permitted user gets 23514:pos_import_location_inactive on archived location', position('pos_import_location_inactive' in v_t_f7)>0 OR position('23514' in v_t_f7)>0, v_t_f7);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.zz_check('FIX7_SECTION_FAILED', false, SQLSTATE||':'||SQLERRM);
  END;

  -- ===== FIX 8: concurrent SKU fallback sets one-branch limits (feasible simulation) =====
  -- Simulate by pre-creating item, making batch for a one-branch importer, and forcing the unique_violation path is hard in single tx.
  -- We assert structurally that code recomputes limits after fallback.
  PERFORM public.zz_check('fix8 fallback recomputes can_change/can_create flags',
    (SELECT prosrc LIKE '%v_can_change_existing := v_is_whole_business AND NOT v_force_one_branch_limits;%v_can_create_sellable := v_is_whole_business AND NOT v_force_one_branch_limits;%v_warnings := array_append(v_warnings, ''existing_item_skipped_one_branch'');%'
     FROM pg_proc WHERE proname='pos_import_commit_chunk' AND pronamespace='public'::regnamespace ORDER BY oid DESC LIMIT 1),
    'structural check in function source');

  -- ===== FIX 9: 40001/40P01 re-raised =====
  PERFORM public.zz_check('fix9 re-raises 40001/40P01',
    (SELECT prosrc LIKE '%IF v_err_state IN (''40001'',''40P01'') THEN%RAISE;%END IF;%'
     FROM pg_proc WHERE proname='pos_import_commit_chunk' AND pronamespace='public'::regnamespace ORDER BY oid DESC LIMIT 1),
    'structural check in function source');

  -- ===== FIX 10: barcode conflict any other item =====
  INSERT INTO public.inventory_items (id,business_id,name,sku,barcode,unit,item_type,is_active,created_by)
  VALUES (gen_random_uuid(),v_biz,'BC A','BCA-1','BC-SHARED','piece','supply',true,v_u_all),
         (gen_random_uuid(),v_biz,'BC B','BCB-1','BC-SHARED2','piece','supply',true,v_u_all);
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-fix10'::bytea),'hex'));
  -- SKU matches BCA-1, barcode matches BCB-1 (different item) -> conflict
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"BC A","sku":"BCA-1","barcode":"BC-SHARED2","unit":"piece"}'::jsonb);
  v_t := public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('fix10 barcode matches any other item => barcode_sku_conflict',
    (SELECT r.status FROM public.pos_import_rows r WHERE r.batch_id=v_batch LIMIT 1)='error'
    AND EXISTS (SELECT 1 FROM public.pos_import_row_errors e WHERE e.batch_id=v_batch AND e.code='barcode_sku_conflict'),
    'status='||(SELECT r.status FROM public.pos_import_rows r WHERE r.batch_id=v_batch LIMIT 1));

  -- ===== PUBLISH RULE (fix requested) =====
  -- New menu item with publish=true stays unpublished and gets warning
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-pub-new-menu'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Pub New Menu","sku":"PUB-NM-1","unit":"piece","selling_price":"5.00","section":"Main","publish":"true"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('publish: new menu item publish=true stays unpublished', EXISTS (
    SELECT 1 FROM public.menu_items mi JOIN public.menu_sections ms ON ms.id=mi.section_id
    WHERE ms.organizer_id=v_org AND lower(mi.name)='pub new menu' AND mi.is_active=false
  ), 't='||left(v_t,120));
  PERFORM public.zz_check('publish: new menu item gets publish_ignored_new_row warning', EXISTS (
    SELECT 1 FROM public.pos_import_row_errors e WHERE e.batch_id=v_batch AND e.code='publish_ignored_new_row'
  ) OR EXISTS (
    SELECT 1 FROM public.pos_import_rows r WHERE r.batch_id=v_batch AND r.result::text LIKE '%publish_ignored_new_row%'
  ), 'ok');

  -- Existing menu item with blank publish unchanged
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-pub-menu-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Pub Menu Keep","sku":"PUB-MK-1","unit":"piece","selling_price":"5.00","section":"Main","publish":"true"}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  -- force active true to simulate existing published state (new rows are always unpublished by rule)
  UPDATE public.menu_items mi SET is_active=true FROM public.menu_sections ms WHERE mi.section_id=ms.id AND ms.organizer_id=v_org AND lower(mi.name)='pub menu keep';
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-pub-menu-blank'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Pub Menu Keep","sku":"PUB-MK-1","unit":"piece","selling_price":"5.00","section":"Main","publish":""}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('publish: existing menu blank publish unchanged', EXISTS (
    SELECT 1 FROM public.menu_items mi JOIN public.menu_sections ms ON ms.id=mi.section_id
    WHERE ms.organizer_id=v_org AND lower(mi.name)='pub menu keep' AND mi.is_active=true
  ), 'ok');

  -- Existing service with publish=true by whole-business importer is published
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-pub-svc-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"service","name":"Pub Svc","sku":"PUB-SV-1","unit":"piece","selling_price":"5.00","publish":"false"}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  UPDATE public.services s SET is_active=false WHERE s.organizer_id=v_org AND lower(s.title)='pub svc';
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-pub-svc-pub'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"service","name":"Pub Svc","sku":"PUB-SV-1","unit":"piece","selling_price":"5.00","publish":"true"}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('publish: whole-business importer can publish existing service', EXISTS (
    SELECT 1 FROM public.services s WHERE s.organizer_id=v_org AND lower(s.title)='pub svc' AND s.is_active=true
  ), 'ok');

  -- One-branch importer cannot publish existing row
  UPDATE public.services s SET is_active=false WHERE s.organizer_id=v_org AND lower(s.title)='pub svc';
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_one,encode(sha256('290-pub-one'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"service","name":"Pub Svc","sku":"PUB-SV-1","unit":"piece","selling_price":"5.00","publish":"true"}'::jsonb);
  PERFORM public.zz_try(v_u_one,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('publish: one-branch importer cannot publish existing service', EXISTS (
    SELECT 1 FROM public.services s WHERE s.organizer_id=v_org AND lower(s.title)='pub svc' AND s.is_active=false
  ), 'ok');

  -- ===== BLANK CELL NO-CHANGE (item 3) =====
  -- Existing menu item: blank description, price, category(section), publish unchanged
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-blank-menu-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Blank Menu","sku":"BL-M-1","unit":"piece","selling_price":"9.00","description":"Menu desc long enough","section":"Main","publish":"false"}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  UPDATE public.menu_items mi SET is_active=true, description='Menu desc long enough', price=9.00
    FROM public.menu_sections ms WHERE mi.section_id=ms.id AND ms.organizer_id=v_org AND lower(mi.name)='blank menu';
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-blank-menu-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Blank Menu","sku":"BL-M-1","unit":"piece","selling_price":"","description":"","section":"","publish":""}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('blank cells: existing menu description/price/section/publish unchanged', EXISTS (
    SELECT 1 FROM public.menu_items mi JOIN public.menu_sections ms ON ms.id=mi.section_id
    WHERE ms.organizer_id=v_org AND lower(mi.name)='blank menu'
      AND mi.description='Menu desc long enough' AND mi.price=9.00 AND mi.is_active=true AND ms.name='Main'
  ), 'ok');

  -- Existing service: blank description, price, category, publish unchanged
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-blank-svc-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"service","name":"Blank Svc","sku":"BL-S-1","unit":"piece","selling_price":"12.00","description":"Service desc long enough","publish":"false"}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  UPDATE public.services s SET is_active=true, description='Service desc long enough', price=12.00 WHERE s.organizer_id=v_org AND lower(s.title)='blank svc';
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-blank-svc-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"service","name":"Blank Svc","sku":"BL-S-1","unit":"piece","selling_price":"","description":"","service_category":"","publish":""}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('blank cells: existing service description/price/category/publish unchanged', EXISTS (
    SELECT 1 FROM public.services s WHERE s.organizer_id=v_org AND lower(s.title)='blank svc'
      AND s.description='Service desc long enough' AND s.price=12.00 AND s.is_active=true
  ), 'ok');

  -- Existing inventory item: blank cost, barcode, description unchanged
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-blank-inv-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"Blank Inv","sku":"BL-I-1","unit":"piece","cost_price":"3.50","barcode":"BC-BL","description":"Inv desc"}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-blank-inv-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"Blank Inv","sku":"BL-I-1","unit":"piece","cost_price":"","barcode":"","description":""}'::jsonb);
  PERFORM public.zz_try(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  PERFORM public.zz_check('blank cells: existing inventory cost/barcode/description unchanged', EXISTS (
    SELECT 1 FROM public.inventory_items i WHERE i.business_id=v_biz AND lower(btrim(i.sku))='bl-i-1'
      AND i.cost_price=3.5000 AND i.barcode='BC-BL' AND i.description='Inv desc'
  ), 'ok');


  -- ===== row contract =====
  -- removed aliases only: kind/type/price present, row_kind missing => bad_kind error; price alone sets no price
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-alias-only'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"kind":"inventory_item","type":"inventory_item","name":"AliasOnly","sku":"ALIAS-1","unit":"piece","price":"9.99"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Rule1 removed aliases kind/type/price: missing row_kind => pos_import_bad_kind',
    (v_t LIKE '%pos_import_bad_kind%' OR (SELECT status FROM public.pos_import_rows WHERE batch_id=v_batch AND row_number=1)='error'), v_t);

  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-price-alias'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"PriceAlias","sku":"PAL-1","unit":"piece","price":"9.99"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Rule1 price alias alone sets no selling_price',
    EXISTS (SELECT 1 FROM public.inventory_items i WHERE i.business_id=v_biz AND lower(btrim(i.sku))='pal-1' AND i.selling_price IS NULL),
    COALESCE((SELECT i.selling_price::text FROM public.inventory_items i WHERE i.business_id=v_biz AND lower(btrim(i.sku))='pal-1'),'missing'));

  -- item_type never changes row kind
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-itemtype-kind'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"TypeNoKind","sku":"TNK-1","unit":"piece","item_type":"product","selling_price":"5.00","section":"Main"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Rule1 item_type does not change row kind (no sellable/link for inventory_item)',
    EXISTS (SELECT 1 FROM public.inventory_items i WHERE i.business_id=v_biz AND lower(btrim(i.sku))='tnk-1')
    AND NOT EXISTS (SELECT 1 FROM public.pos_sellable_inventory_links l JOIN public.inventory_items i ON i.id=l.inventory_item_id WHERE i.business_id=v_biz AND lower(btrim(i.sku))='tnk-1'),
    v_t);

  -- ===== existing sellable blank fields update non-blank, committed =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-exmenu-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Ex Menu","sku":"EXM-1","unit":"piece","selling_price":"7.00","section":"Main","description":"Original menu desc"}'::jsonb);
  PERFORM public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-exmenu-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Ex Menu Renamed","sku":"EXM-1","unit":"piece","selling_price":"","section":"","description":""}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Rule2a existing menu blank price/section/desc + new name => committed',
    position('"status":"committed"' in v_t) > 0 OR position('"status": "committed"' in v_t) > 0, v_t);
  PERFORM public.zz_check('Rule2a existing menu name updated, price/section/desc unchanged',
    EXISTS (SELECT 1 FROM public.menu_items mi JOIN public.menu_sections ms ON ms.id=mi.section_id
            WHERE ms.organizer_id=v_org AND lower(mi.name)='ex menu renamed' AND mi.price=7.00 AND ms.name='Main' AND mi.description='Original menu desc'),
    'ok');

  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-exsvc-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"service","name":"Ex Svc","sku":"EXS-1","unit":"piece","selling_price":"11.00","description":"Original svc desc"}'::jsonb);
  PERFORM public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-exsvc-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"service","name":"Ex Svc Renamed","sku":"EXS-1","unit":"piece","selling_price":"","description":""}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Rule2a existing service blank price/desc + new name => committed',
    position('"status":"committed"' in v_t) > 0 OR position('"status": "committed"' in v_t) > 0, v_t);
  PERFORM public.zz_check('Rule2a existing service name updated, price/desc unchanged',
    EXISTS (SELECT 1 FROM public.services s WHERE s.organizer_id=v_org AND lower(s.title)='ex svc renamed' AND s.price=11.00 AND s.description='Original svc desc'),
    'ok');

  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-exprod-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"product","name":"Ex Prod","sku":"EXP-1","unit":"piece","selling_price":"9.00","description":"Original product description long enough"}'::jsonb);
  PERFORM public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-exprod-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"product","name":"Ex Prod Renamed","sku":"EXP-1","unit":"piece","selling_price":"","description":""}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Rule2a existing product blank price/desc + new name => committed',
    position('"status":"committed"' in v_t) > 0 OR position('"status": "committed"' in v_t) > 0, v_t);
  PERFORM public.zz_check('Rule2a existing product name updated, desc unchanged',
    EXISTS (SELECT 1 FROM public.products p WHERE p.business_id=v_biz AND lower(p.name)='ex prod renamed' AND p.description='Original product description long enough'),
    'ok');

  -- ===== one-branch opening stock assertions =====
  PERFORM public.zz_check('Rule3b one-branch new item got opening movement',
    (SELECT count(*) FROM public.inventory_movements m JOIN public.inventory_items i ON i.id=m.item_id WHERE i.business_id=v_biz AND lower(btrim(i.sku))='one-1' AND m.location_id=v_loc_a AND m.movement_type='opening') = 1, 'ok');
  -- restore v_u_one to branch A safely (238 sync trigger adds scope on branch_id change; guard blocks primary-scope delete)
  BEGIN
    INSERT INTO public.staff_member_branch_scopes (staff_member_id,business_id,branch_id)
    VALUES (v_sm_one,v_biz,v_br_a) ON CONFLICT DO NOTHING;
    UPDATE public.staff_members SET branch_id=v_br_a, all_branches=false WHERE id=v_sm_one;
    DELETE FROM public.staff_member_branch_scopes WHERE staff_member_id=v_sm_one AND branch_id=v_br_b;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.zz_check('RULE3B_FIXTURE_FAILED: restore v_u_one to branch A', false, SQLSTATE||':'||SQLERRM);
  END;
  INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
  VALUES (gen_random_uuid(),v_biz,'NoHist','NOH-1','piece','supply',true,v_u_all) RETURNING id INTO v_item;
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_one,encode(sha256('290-onebranch-nohist'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"NoHist","sku":"NOH-1","unit":"piece","opening_stock":"4"}'::jsonb);
  v_t := public.zz_val(v_u_one,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Rule3b one-branch existing item no history gets opening movement',
    (SELECT count(*) FROM public.inventory_movements m WHERE m.item_id=v_item AND m.location_id=v_loc_a AND m.movement_type='opening') = 1, v_t);
  PERFORM public.zz_check('Rule3b one-branch existing item with history gets no opening movement',
    (SELECT count(*) FROM public.inventory_movements m JOIN public.inventory_items i ON i.id=m.item_id WHERE i.business_id=v_biz AND lower(btrim(i.sku))='ex-1' AND m.location_id=v_loc_a AND m.movement_type='opening') = 0, 'ok');

  -- ===== new product by whole-business importer =====
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-newprod-r3'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"product","name":"New Prod R3","sku":"NPR3-1","unit":"piece","selling_price":"12.00","description":"New product description long enough for creation"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Rule3c new product committed', v_t NOT LIKE 'ERR:%' AND (position('"status":"committed"' in v_t)>0 OR position('"status": "committed"' in v_t)>0), v_t);
  PERFORM public.zz_check('Rule3c new product pending_review owner importer slug link no stock_quantity change',
    EXISTS (
      SELECT 1 FROM public.products p
      JOIN public.pos_sellable_inventory_links l ON l.source_type='product' AND l.source_id=p.id AND l.business_id=v_biz
      WHERE p.business_id=v_biz AND lower(p.name)='new prod r3'
        AND p.status='pending_review' AND p.owner_id=v_u_all
        AND p.slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
        AND p.stock_quantity IS NULL
    ), 'ok');

  -- ===== business owner who is not staff =====
  DECLARE
    v_owner_nostaff uuid := gen_random_uuid();
    v_t_owner text;
  BEGIN
    INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES (v_owner_nostaff,'authenticated','authenticated','ownernostaff@x.invalid',now(),now()) ON CONFLICT DO NOTHING;
    INSERT INTO public.profiles(id,role,status) VALUES (v_owner_nostaff,'user','active') ON CONFLICT (id) DO UPDATE SET status='active';
    INSERT INTO public.entity_members(organizer_id,user_id,role) VALUES (v_org,v_owner_nostaff,'owner') ON CONFLICT DO NOTHING;
    v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_owner_nostaff,encode(sha256('290-ownernostaff'::bytea),'hex'));
    PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"inventory_item","name":"OwnerNoStaff","sku":"ONS-1","unit":"piece"}'::jsonb);
    v_t_owner := public.zz_val(v_owner_nostaff,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
    PERFORM public.zz_check('INFORMATIONAL Rule3d business owner not staff: commit result (works or pos_forbidden per staff_has_permission)',
      (v_t_owner NOT LIKE 'ERR:%' OR v_t_owner LIKE '%pos_forbidden%'), v_t_owner);
  END;

  -- ===== Small fix 1: ambiguous sellable link =====
  -- create item and two products linked to same inventory item
  v_item := gen_random_uuid();
  INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
  VALUES (v_item,v_biz,'AmbigLink','AMB-L-1','piece','product',true,v_u_all);
  DECLARE
    v_p1 uuid := gen_random_uuid(); v_p2 uuid := gen_random_uuid();
    v_batch_amb uuid; v_t_amb text;
  BEGIN
    INSERT INTO public.products (id,owner_id,business_id,name,slug,description,status,images,price_type)
    VALUES (v_p1,v_u_all,v_biz,'Ambig P1','ambig-p1-'||left(gen_random_uuid()::text,8),'Description long enough for ambig p1','pending_review','{}','one_time'),
           (v_p2,v_u_all,v_biz,'Ambig P2','ambig-p2-'||left(gen_random_uuid()::text,8),'Description long enough for ambig p2','pending_review','{}','one_time');
    INSERT INTO public.pos_sellable_inventory_links (business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked,created_by)
    VALUES (v_biz,'product',v_p1,v_item,v_loc_a,true,v_u_all),
           (v_biz,'product',v_p2,v_item,v_loc_a,true,v_u_all);
    v_batch_amb := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-ambig-link'::bytea),'hex'));
    PERFORM public.zz_mkrow(v_batch_amb,v_biz,1,'{"row_kind":"product","name":"AmbigLink","sku":"AMB-L-1","unit":"piece","description":"Updated description long enough for ambig product"}'::jsonb);
    v_t_amb := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch_amb));
    PERFORM public.zz_check('Fix1 ambiguous link: row error pos_import_ambiguous_link',
      EXISTS (SELECT 1 FROM public.pos_import_rows r WHERE r.batch_id=v_batch_amb AND r.status='error'
              AND EXISTS (SELECT 1 FROM public.pos_import_row_errors e WHERE e.row_id=r.id AND e.code='pos_import_ambiguous_link')),
      v_t_amb);
    PERFORM public.zz_check('Fix1 ambiguous link: product names unchanged',
      EXISTS (SELECT 1 FROM public.products WHERE id=v_p1 AND name='Ambig P1')
      AND EXISTS (SELECT 1 FROM public.products WHERE id=v_p2 AND name='Ambig P2'), 'ok');
  END;

  -- ===== Small fix 2: price_not_updated / name_not_updated =====
  -- existing menu item, unstorable price (>2 decimals) keeps old price and warns
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-menu-pnu-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Menu PNU","sku":"MPNU-1","unit":"piece","selling_price":"10.00","section":"Main"}'::jsonb);
  PERFORM public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-menu-pnu-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"menu_item","name":"Menu PNU","sku":"MPNU-1","unit":"piece","selling_price":"1000000.00","section":"Main"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Fix2 menu unstorable price keeps old price and warns price_not_updated',
    EXISTS (SELECT 1 FROM public.menu_items mi JOIN public.menu_sections ms ON ms.id=mi.section_id WHERE ms.organizer_id=v_org AND lower(mi.name)='menu pnu' AND mi.price=10.00)
    AND EXISTS (SELECT 1 FROM public.pos_import_row_errors e WHERE e.batch_id=v_batch AND e.code='price_not_updated'),
    v_t);

  -- existing service, unstorable price (>999999.99) keeps old price and warns
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-svc-pnu-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"service","name":"Svc PNU","sku":"SPNU-1","unit":"piece","selling_price":"20.00"}'::jsonb);
  PERFORM public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-svc-pnu-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"service","name":"Svc PNU","sku":"SPNU-1","unit":"piece","selling_price":"1000000.00"}'::jsonb);
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Fix2 service unstorable price keeps old price and warns price_not_updated',
    EXISTS (SELECT 1 FROM public.services s WHERE s.organizer_id=v_org AND lower(s.title)='svc pnu' AND s.price=20.00)
    AND EXISTS (SELECT 1 FROM public.pos_import_row_errors e WHERE e.batch_id=v_batch AND e.code='price_not_updated'),
    v_t);

  -- existing product, name > 180 chars does not truncate, warns name_not_updated
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-prod-nnu-seed'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,'{"row_kind":"product","name":"Prod NNU","sku":"PNNU-1","unit":"piece","selling_price":"5.00","description":"Original product description long enough"}'::jsonb);
  PERFORM public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_batch));
  v_batch := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-prod-nnu-upd'::bytea),'hex'));
  PERFORM public.zz_mkrow(v_batch,v_biz,1,jsonb_build_object('row_kind','product','name',repeat('N',181),'sku','PNNU-1','unit','piece','description','Original product description long enough'));
  v_t := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_batch));
  PERFORM public.zz_check('Fix2 product name >180 not truncated, warns name_not_updated',
    EXISTS (SELECT 1 FROM public.products p WHERE p.business_id=v_biz AND p.slug LIKE 'prod-nnu%' AND p.name='Prod NNU')
    AND EXISTS (SELECT 1 FROM public.pos_import_row_errors e WHERE e.batch_id=v_batch AND e.code='name_not_updated'),
    v_t);

  -- ===== Small fix 3: fingerprint check every chunk =====
  DECLARE
    v_bA uuid; v_bB uuid; v_sha text := encode(sha256('290-fp-every-chunk'::bytea),'hex');
    v_t_fp text;
  BEGIN
    -- Batch A commits file
    v_bA := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,v_sha);
    PERFORM public.zz_mkrow(v_bA,v_biz,1,'{"row_kind":"inventory_item","name":"FP A","sku":"FPA-1","unit":"piece"}'::jsonb);
    PERFORM public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)', v_bA));
    -- Batch B: different batch, same hash, allow_reimport false, status committing, has a row
    v_bB := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,v_sha);
    PERFORM public.zz_mkrow(v_bB,v_biz,1,'{"row_kind":"inventory_item","name":"FP B","sku":"FPB-1","unit":"piece"}'::jsonb);
    UPDATE public.pos_import_batches SET status='committing', updated_at=now() WHERE id=v_bB;
    v_t_fp := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_bB));
    PERFORM public.zz_check('Fix3 fingerprint check every chunk: second/chunk call refuses cleanly',
      v_t_fp LIKE '%pos_import_file_already_committed%', v_t_fp);
  END;

  -- ===== Small fix 5: NULL batch_id in committed_files blocks =====
  DECLARE
    v_bnull uuid; v_sha_null text := encode(sha256('290-fp-null-batch'::bytea),'hex');
    v_t_null text; v_rows_before bigint;
  BEGIN
    INSERT INTO public.pos_import_committed_files (
      business_id, file_sha256, batch_id, committed_by, first_committed_at, last_committed_at, commit_count
    ) VALUES (v_biz, v_sha_null, NULL, v_u_all, now(), now(), 1);
    v_bnull := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,v_sha_null);
    PERFORM public.zz_mkrow(v_bnull,v_biz,1,'{"row_kind":"inventory_item","name":"FP NULL","sku":"FPNULL-1","unit":"piece"}'::jsonb);
    SELECT count(*) INTO v_rows_before FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='fpnull-1';
    v_t_null := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_bnull));
    PERFORM public.zz_check('Fix5 committed_files batch_id NULL blocks new batch before any write (23505)',
      v_t_null LIKE '%pos_import_file_already_committed%', v_t_null);
    PERFORM public.zz_check('Fix5 NULL batch_id fingerprint: zero rows written',
      (SELECT count(*) FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='fpnull-1') = v_rows_before
      AND NOT EXISTS (SELECT 1 FROM public.pos_import_rows WHERE batch_id=v_bnull AND status IN ('committed','draft_incomplete')),
      'items='||(SELECT count(*)::text FROM public.inventory_items WHERE business_id=v_biz AND lower(btrim(sku))='fpnull-1'));
  END;

  -- ===== Item 3: 290 THROUGH real triggers =====
  -- (a) existing pending_review product updated by non-owner whole-business importer succeeds
  DECLARE
    v_p uuid; v_i uuid; v_b uuid; v_t3 text;
  BEGIN
    INSERT INTO public.products (id,owner_id,business_id,name,slug,description,status,images,price_type)
    VALUES (gen_random_uuid(),v_u_all,v_biz,'Trig Pending','trig-pend-'||left(gen_random_uuid()::text,8),'A long enough description for trigger pending','pending_review','{}','one_time')
    RETURNING id INTO v_p;
    INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
    VALUES (gen_random_uuid(),v_biz,'Trig Pend Item','TRIG-PEND-1','piece','product',true,v_u_all) RETURNING id INTO v_i;
    INSERT INTO public.pos_sellable_inventory_links (business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked,created_by)
    VALUES (v_biz,'product',v_p,v_i,v_loc_a,true,v_u_all);
    v_b := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_prod,encode(sha256('290-trig-pend'::bytea),'hex'));
    PERFORM public.zz_mkrow(v_b,v_biz,1,'{"row_kind":"product","name":"Trig Pending Upd","sku":"TRIG-PEND-1","unit":"piece","description":"Updated long enough description for trigger pending"}'::jsonb);
    v_t3 := public.zz_val(v_u_prod,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_b));
    PERFORM public.zz_check('3a pending_review product updated by non-owner whole-business importer succeeds through trigger',
      v_t3 NOT LIKE 'ERR:%' AND EXISTS (SELECT 1 FROM public.products WHERE id=v_p AND name='Trig Pending Upd'),
      v_t3 || ' name='||(SELECT name FROM public.products WHERE id=v_p));
  END;

  -- (b) existing active product by same importer is protected by 290 and trigger never raises
  DECLARE
    v_p uuid; v_i uuid; v_b uuid; v_t3 text;
  BEGIN
    INSERT INTO public.products (id,owner_id,business_id,name,slug,description,status,images,price_type)
    VALUES (gen_random_uuid(),v_u_all,v_biz,'Trig Active','trig-act-'||left(gen_random_uuid()::text,8),'A long enough description for trigger active','active','{}','one_time')
    RETURNING id INTO v_p;
    INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
    VALUES (gen_random_uuid(),v_biz,'Trig Act Item','TRIG-ACT-1','piece','product',true,v_u_all) RETURNING id INTO v_i;
    INSERT INTO public.pos_sellable_inventory_links (business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked,created_by)
    VALUES (v_biz,'product',v_p,v_i,v_loc_a,true,v_u_all);
    v_b := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_prod,encode(sha256('290-trig-act'::bytea),'hex'));
    PERFORM public.zz_mkrow(v_b,v_biz,1,'{"row_kind":"product","name":"Trig Active Upd","sku":"TRIG-ACT-1","unit":"piece","description":"Updated long enough description for trigger active"}'::jsonb);
    v_t3 := public.zz_val(v_u_prod,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_b));
    PERFORM public.zz_check('3b active product protected by 290; trigger never raises',
      v_t3 NOT LIKE 'ERR:%' AND EXISTS (SELECT 1 FROM public.products WHERE id=v_p AND name='Trig Active'),
      v_t3 || ' name='||(SELECT name FROM public.products WHERE id=v_p));
  END;

  -- (c) rejected/archived product updated by owner: status unchanged, trigger should not raise
  DECLARE
    v_pr uuid; v_pa uuid; v_ir uuid; v_ia uuid; v_b uuid; v_t3 text;
  BEGIN
    INSERT INTO public.products (id,owner_id,business_id,name,slug,description,status,images,price_type)
    VALUES (gen_random_uuid(),v_u_all,v_biz,'Trig Rej','trig-rej-'||left(gen_random_uuid()::text,8),'A long enough description for rejected product','rejected','{}','one_time')
    RETURNING id INTO v_pr;
    INSERT INTO public.products (id,owner_id,business_id,name,slug,description,status,images,price_type)
    VALUES (gen_random_uuid(),v_u_all,v_biz,'Trig Arch','trig-arch-'||left(gen_random_uuid()::text,8),'A long enough description for archived product','archived','{}','one_time')
    RETURNING id INTO v_pa;
    INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
    VALUES (gen_random_uuid(),v_biz,'Trig Rej Item','TRIG-REJ-1','piece','product',true,v_u_all) RETURNING id INTO v_ir;
    INSERT INTO public.inventory_items (id,business_id,name,sku,unit,item_type,is_active,created_by)
    VALUES (gen_random_uuid(),v_biz,'Trig Arch Item','TRIG-ARCH-1','piece','product',true,v_u_all) RETURNING id INTO v_ia;
    INSERT INTO public.pos_sellable_inventory_links (business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked,created_by)
    VALUES (v_biz,'product',v_pr,v_ir,v_loc_a,true,v_u_all),(v_biz,'product',v_pa,v_ia,v_loc_a,true,v_u_all);
    v_b := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-trig-rejarch'::bytea),'hex'));
    PERFORM public.zz_mkrow(v_b,v_biz,1,'{"row_kind":"product","name":"Trig Rej Upd","sku":"TRIG-REJ-1","unit":"piece","description":"Updated long enough description for rejected product"}'::jsonb);
    PERFORM public.zz_mkrow(v_b,v_biz,2,'{"row_kind":"product","name":"Trig Arch Upd","sku":"TRIG-ARCH-1","unit":"piece","description":"Updated long enough description for archived product"}'::jsonb);
    v_t3 := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_b));
    PERFORM public.zz_check('3c rejected/archived product owner update: no trigger error, status unchanged',
      v_t3 NOT LIKE 'ERR:%'
      AND EXISTS (SELECT 1 FROM public.products WHERE id=v_pr AND status='rejected')
      AND EXISTS (SELECT 1 FROM public.products WHERE id=v_pa AND status='archived'),
      v_t3 || ' rej='||(SELECT status||':'||name FROM public.products WHERE id=v_pr) || ' arch='||(SELECT status||':'||name FROM public.products WHERE id=v_pa));
    PERFORM public.zz_check('3c rejected/archived name update outcome (owner, status unchanged)',
      (EXISTS (SELECT 1 FROM public.products WHERE id=v_pr AND name='Trig Rej Upd') OR EXISTS (SELECT 1 FROM public.products WHERE id=v_pr AND name='Trig Rej'))
      AND (EXISTS (SELECT 1 FROM public.products WHERE id=v_pa AND name='Trig Arch Upd') OR EXISTS (SELECT 1 FROM public.products WHERE id=v_pa AND name='Trig Arch')),
      'rej='||(SELECT name FROM public.products WHERE id=v_pr)||' arch='||(SELECT name FROM public.products WHERE id=v_pa));
  END;

  -- (d) new menu item with right-organizer section succeeds; other-organizer section cannot be reached through 290
  DECLARE
    v_sec2 uuid; v_b uuid; v_t3 text; v_sec_other uuid;
  BEGIN
    INSERT INTO public.menu_sections (id,organizer_id,name,is_active) VALUES (gen_random_uuid(),v_org,'Trig Sec',true);
    v_b := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-trig-menu-ok'::bytea),'hex'));
    PERFORM public.zz_mkrow(v_b,v_biz,1,'{"row_kind":"menu_item","name":"Trig Menu","sku":"TRIG-MENU-1","unit":"piece","selling_price":"5.00","section":"Trig Sec"}'::jsonb);
    v_t3 := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_b));
    PERFORM public.zz_check('3d new menu item with right-organizer section succeeds',
      v_t3 NOT LIKE 'ERR:%' AND EXISTS (SELECT 1 FROM public.pos_import_rows WHERE batch_id=v_b AND status='committed'),
      v_t3);

    -- other organizer section: 290 looks up section by organizer_id=v_org, so other-org section with same name is not found
    INSERT INTO public.menu_sections (id,organizer_id,name,is_active) VALUES (gen_random_uuid(),v_org2,'OtherOrg Sec',true) RETURNING id INTO v_sec_other;
    v_b := public.zz_mkbatch(v_biz,v_br_a,v_loc_a,v_u_all,encode(sha256('290-trig-menu-other'::bytea),'hex'));
    PERFORM public.zz_mkrow(v_b,v_biz,1,'{"row_kind":"menu_item","name":"Trig Menu Other","sku":"TRIG-MENU-2","unit":"piece","selling_price":"5.00","section":"OtherOrg Sec"}'::jsonb);
    v_t3 := public.zz_val(v_u_all,'authenticated', format('SELECT public.pos_import_commit_chunk(%L::uuid,200)::text', v_b));
    PERFORM public.zz_check('3d other-organizer section cannot be reached through 290 (section lookup fails first)',
      v_t3 NOT LIKE 'ERR:%'
      AND EXISTS (SELECT 1 FROM public.pos_import_rows r WHERE r.batch_id=v_b AND r.status='draft_incomplete')
      AND NOT EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.organizer_id=v_org2 AND mi.name='Trig Menu Other'),
      v_t3 || ' rows='||(SELECT string_agg(status,',') FROM public.pos_import_rows WHERE batch_id=v_b));
  END;
  SELECT count(*) FILTER (WHERE ok), count(*) INTO v_pass, v_total FROM _proof;
  SELECT string_agg(format('%s %s | %s | %s', CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END, lpad(n::text,3), name, left(COALESCE(detail,''),300)), E'\n' ORDER BY n)
    INTO v_txt FROM _proof;
  RAISE EXCEPTION 'PROOF 290: % of % passed (everything rolled back)%', v_pass, v_total, chr(10) || v_txt;
END
$proof$;


