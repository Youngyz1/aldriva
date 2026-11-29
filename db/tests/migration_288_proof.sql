-- db/tests/migration_288_proof.sql
-- DRAFT ONLY. Self-contained staging proof for migration 288 (POS Phase 1 foundation).
-- FILL IN: real staging IDs required for v_biz, v_org, v_owner, v_manager, v_viewer before running.
-- Real-ID copy must live outside repo (e.g. C:\Users\Youngyz\pos-local\migration_288_proof_local.sql).
-- 288 is applied on staging; verification 33/33. This proof targets 48 cases.
--
-- Placeholder IDs below: v_biz, v_org, v_owner, v_manager, v_viewer. Fill from staging before running.
-- Everything else is CREATED in setup and rolled back. No IDs borrowed from 281 proof.
--
-- Run as postgres/superuser. Expected: ends with intentional exception
-- "PROOF 288: N of N passed (everything rolled back)".
--
-- pos_can_manage (288:345-355): entity owner/admin/manager on organizer
--   OR is_staff_branch_manager(biz, branch) [NULL branch => false, 231:122]
--   OR staff_has_permission(biz,'pos.settings.manage',branch)
-- pos_can_view (288:357-367): pos_can_manage OR staff_has_permission(pos.view/sell).
-- For business-wide call (branch NULL), staff_has_permission branch-3 requires
-- sm.all_branches=true (249). Therefore manager setup: staff_members row in v_biz
-- with all_branches=true, active manager platform role (has pos.settings.manage by 287).
-- Cashier setup: separate temp auth user + staff_members row with custom role having only pos.sell.

DO $proof$
DECLARE
  -- FILL IN: real staging IDs (see migration_281_proof_local.sql)
  v_biz uuid := '00000000-0000-0000-0000-00000000b001'::uuid; -- :BIZ_ID
  v_org uuid := '00000000-0000-0000-0000-000000000a01'::uuid; -- :ORG_ID
  v_owner uuid := '00000000-0000-0000-0000-00000000c001'::uuid; -- :OWNER_USER_ID
  v_manager uuid := '00000000-0000-0000-0000-00000000c002'::uuid; -- :MANAGER_USER_ID
  v_viewer uuid := '00000000-0000-0000-0000-00000000c003'::uuid; -- :VIEWER_USER_ID

  -- Created in setup (rolled back)
  v_cashier uuid;
  v_outsider uuid := v_viewer; -- viewer has no POS access; separate from cashier
  v_mgr_role uuid;
  v_cashier_role uuid;
  v_mgr_sm uuid;
  v_cashier_sm uuid;
  v_loc uuid;
  v_item uuid;
  v_product uuid;
  v_menu uuid;
  v_service uuid;
  v_vehicle uuid;
  -- second/other fixtures
  v_biz2 uuid;
  v_org2 uuid;
  v_loc2 uuid;
  v_item2 uuid;
  v_product2 uuid;
  v_menu2 uuid;
  v_service2 uuid;
  v_vehicle2 uuid;
  v_sec uuid;
  v_sec2 uuid;
  -- temp case business
  v_biz_tmp uuid;
  v_loc_tmp uuid;
  v_item_tmp uuid;
  v_n int;
  v_count bigint;
  v_pass int; v_total int; v_txt text;
BEGIN
  CREATE TEMP TABLE _proof (n numeric, name text, ok boolean, detail text) ON COMMIT DROP;

  -- Helpers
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

  EXECUTE $f$
  CREATE FUNCTION public.zz_expect(p_n numeric, p_name text, p_uid uuid, p_role text, p_sql text, p_expect text) RETURNS void
  LANGUAGE plpgsql AS $b$
  DECLARE r text;
  BEGIN
    r := public.zz_try(p_uid, p_role, p_sql);
    INSERT INTO _proof VALUES (p_n, p_name, r LIKE p_expect || '%', r);
  END $b$
  $f$;

  -- ===== SETUP (all rolled back) =====
  -- Safety: no deletes of real rows
  SELECT count(*) INTO v_count FROM public.pos_sellable_inventory_links WHERE business_id = v_biz;
  IF v_count <> 0 THEN RAISE EXCEPTION 'PROOF 288 SETUP ABORT: pos_sellable_inventory_links has % rows for v_biz', v_count; END IF;
  SELECT count(*) INTO v_count FROM public.pos_settings WHERE business_id = v_biz;
  IF v_count <> 0 THEN RAISE EXCEPTION 'PROOF 288 SETUP ABORT: pos_settings has % rows for v_biz', v_count; END IF;

  -- Manager: update existing (v_biz, v_manager) staff member; do NOT insert a second row.
  -- staff_members unique: staff_members_id_business_id_key UNIQUE (id,business_id) (231:276),
  -- uq_staff_members_business_auth_user UNIQUE (business_id,auth_user_id) WHERE auth_user_id IS NOT NULL (231:299-301).
  -- staff_member_roles unique: uq_staff_member_roles_member_role UNIQUE (staff_member_id,role_id) (231:336).
  SELECT id INTO v_mgr_role FROM public.staff_roles WHERE role_scope='platform' AND is_active AND platform_role='manager' LIMIT 1;
  IF v_mgr_role IS NULL THEN RAISE EXCEPTION 'PROOF 288 SETUP ABORT: manager platform role not found'; END IF;
  SELECT id INTO v_mgr_sm
    FROM public.staff_members
   WHERE business_id = v_biz AND auth_user_id = v_manager
   ORDER BY created_at DESC NULLS LAST, id DESC
   LIMIT 1;
  IF v_mgr_sm IS NOT NULL THEN
    UPDATE public.staff_members
       SET all_branches = true, branch_id = NULL, status = 'active'
     WHERE id = v_mgr_sm;
  ELSE
    v_mgr_sm := gen_random_uuid();
    INSERT INTO public.staff_members
    SELECT (jsonb_populate_record(NULL::public.staff_members,
             to_jsonb(sm) || jsonb_build_object('id',v_mgr_sm,'business_id',v_biz,'auth_user_id',v_manager,'branch_id',NULL,'status','active','all_branches',true))).*
    FROM public.staff_members sm LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN RAISE EXCEPTION 'PROOF 288 SETUP ABORT: could not clone staff_members for manager fallback'; END IF;
  END IF;
  INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active)
  VALUES (v_mgr_sm,v_biz,v_mgr_role,true)
  ON CONFLICT (staff_member_id, role_id) DO NOTHING;

  -- Cashier: existing auth user, not owner/manager/viewer, no staff row in v_biz. No auth.users clone.
  SELECT u.id INTO v_cashier
    FROM auth.users u
   WHERE u.id NOT IN (v_owner, v_manager, v_viewer)
     AND NOT EXISTS (SELECT 1 FROM public.staff_members sm WHERE sm.business_id = v_biz AND sm.auth_user_id = u.id)
   ORDER BY u.created_at DESC NULLS LAST, u.id DESC
   LIMIT 1;
  IF v_cashier IS NULL THEN
    RAISE EXCEPTION 'PROOF 288 SETUP ABORT: no existing auth user available for cashier (not owner/manager/viewer, no staff row in v_biz)';
  END IF;

  BEGIN
    INSERT INTO public.staff_roles (id,business_id,name,description,role_scope,is_active)
    VALUES (gen_random_uuid(), v_biz, 'ZZ POS Proof Cashier '||left(v_cashier::text,8), 'proof only', 'business', true)
    RETURNING id INTO v_cashier_role;
    INSERT INTO public.staff_role_permissions (role_id, permission_id)
    SELECT v_cashier_role, sp.id FROM public.staff_permissions sp WHERE sp.key='pos.sell';
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN RAISE EXCEPTION 'pos.sell permission not found for cashier role (count=%)', v_n; END IF;

    SELECT id INTO v_cashier_sm
      FROM public.staff_members
     WHERE business_id = v_biz AND auth_user_id = v_cashier
     ORDER BY created_at DESC NULLS LAST, id DESC
     LIMIT 1;
    IF v_cashier_sm IS NOT NULL THEN
      UPDATE public.staff_members SET all_branches=true, branch_id=NULL, status='active' WHERE id=v_cashier_sm;
    ELSE
      v_cashier_sm := gen_random_uuid();
      INSERT INTO public.staff_members
      SELECT (jsonb_populate_record(NULL::public.staff_members,
               to_jsonb(sm) || jsonb_build_object('id',v_cashier_sm,'business_id',v_biz,'auth_user_id',v_cashier,'branch_id',NULL,'status','active','all_branches',true))).*
      FROM public.staff_members sm LIMIT 1;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN RAISE EXCEPTION 'could not clone staff_members for cashier'; END IF;
    END IF;
    INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active)
    VALUES (v_cashier_sm,v_biz,v_cashier_role,true)
    ON CONFLICT (staff_member_id, role_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (0, 'cashier-role setup', false, 'FAIL: '||SQLSTATE||':'||SQLERRM);
    RAISE EXCEPTION 'PROOF 288 SETUP ABORT: cashier-role setup failed: %:%', SQLSTATE, SQLERRM;
  END;

  -- Location and inventory item in v_biz (clone existing rows; fail loudly if no item)
  BEGIN
    v_loc := gen_random_uuid();
    INSERT INTO public.inventory_locations
    SELECT (jsonb_populate_record(NULL::public.inventory_locations,
             to_jsonb(l) || jsonb_build_object('id',v_loc,'business_id',v_biz,'branch_id',NULL,'name','ZZ POS Proof Loc','is_default',false,'status','active'))).*
    FROM public.inventory_locations l WHERE l.business_id = v_biz LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      INSERT INTO public.inventory_locations
      SELECT (jsonb_populate_record(NULL::public.inventory_locations,
               to_jsonb(l) || jsonb_build_object('id',v_loc,'business_id',v_biz,'branch_id',NULL,'name','ZZ POS Proof Loc','is_default',false,'status','active'))).*
      FROM public.inventory_locations l LIMIT 1;
      GET DIAGNOSTICS v_n = ROW_COUNT;
    END IF;
    IF v_n <> 1 THEN RAISE EXCEPTION 'could not clone inventory_locations'; END IF;

    v_item := gen_random_uuid();
    INSERT INTO public.inventory_items
    SELECT (jsonb_populate_record(NULL::public.inventory_items,
             to_jsonb(i) || jsonb_build_object('id',v_item,'business_id',v_biz,'name','ZZ POS Proof Item','sku',NULL,'is_active',true))).*
    FROM public.inventory_items i WHERE i.business_id = v_biz LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN RAISE EXCEPTION 'no inventory_items row to clone for v_biz; create one in UI first'; END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (0,'fixture: location/item',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
    RAISE EXCEPTION 'PROOF 288 SETUP ABORT [location/item]: %:%', SQLSTATE, SQLERRM;
  END;

  -- Product in v_biz: direct INSERT (no clone/fallback). Staging products count=0.
  -- products constraints/triggers/FKs (staging_schema.sql):
  -- 13054 owner_id uuid NOT NULL; 13056 name NOT NULL; 13057 slug NOT NULL; 13058 description NOT NULL
  -- 13079 description_check >=20; 13081 name_check 3..180; 13086 slug_check regex; 13087 status_check default pending_review
  -- 15876 products_slug_key UNIQUE (slug); 21952 products_business_id_fkey FK (business_id)->businesses ON DELETE SET NULL
  -- 21960 products_owner_id_fkey FK (owner_id)->auth.users ON DELETE CASCADE
  -- 19836 trg_enforce_product_status_transition BEFORE UPDATE only; 20081 trg_products_updated_at BEFORE INSERT OR UPDATE
  BEGIN
    v_product := gen_random_uuid();
    INSERT INTO public.products (id, owner_id, business_id, name, slug, description)
    VALUES (v_product, v_owner, v_biz, 'ZZ POS Proof Product', 'zz-pos-proof-product-'||left(v_product::text,8), 'proof fixture row, rolled back at the end of the test');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (0,'fixture: product',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
    RAISE EXCEPTION 'PROOF 288 SETUP ABORT [product]: %:%', SQLSTATE, SQLERRM;
  END;

  -- Menu item in v_org. section_id NOT NULL, no default (staging_schema.sql:12441).
  -- FK menu_items_section_id_fkey -> menu_sections(id) ON DELETE CASCADE (21616).
  -- Trigger trg_menu_items_organizer_match BEFORE INSERT OR UPDATE (19920) calls check_menu_item_organizer_match() (1445-1460):
  --   raises 23503 if section missing or NEW.organizer_id <> section.organizer_id.
  -- Therefore section_id cloned from another organizer would FAIL trigger unless section also belongs to v_org.
  -- menu_sections constraints (staging_schema.sql:12585-12597): PK 15684, FK organizer_id->organizers 21648,
  -- no UNIQUE except PK; trg_menu_sections_updated_at BEFORE UPDATE only 19983.
  BEGIN
    SELECT ms.id INTO v_sec FROM public.menu_sections ms WHERE ms.organizer_id = v_org ORDER BY ms.created_at DESC NULLS LAST, ms.id DESC LIMIT 1;
    IF v_sec IS NULL THEN
      v_sec := gen_random_uuid();
      INSERT INTO public.menu_sections
      SELECT (jsonb_populate_record(NULL::public.menu_sections,
               to_jsonb(ms) || jsonb_build_object('id',v_sec,'organizer_id',v_org,'name','ZZ POS Proof Section','description','proof fixture row, rolled back at the end of the test','position',0,'is_active',true))).*
      FROM public.menu_sections ms LIMIT 1;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN RAISE EXCEPTION 'could not clone menu_sections for v_org'; END IF;
    END IF;
    v_menu := gen_random_uuid();
    INSERT INTO public.menu_items
    SELECT (jsonb_populate_record(NULL::public.menu_items,
             to_jsonb(m) || jsonb_build_object('id',v_menu,'organizer_id',v_org,'section_id',v_sec,'name','ZZ POS Proof Menu'))).*
    FROM public.menu_items m WHERE m.organizer_id = v_org LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      INSERT INTO public.menu_items
      SELECT (jsonb_populate_record(NULL::public.menu_items,
               to_jsonb(m) || jsonb_build_object('id',v_menu,'organizer_id',v_org,'section_id',v_sec,'name','ZZ POS Proof Menu'))).*
      FROM public.menu_items m LIMIT 1;
      GET DIAGNOSTICS v_n = ROW_COUNT;
    END IF;
    IF v_n <> 1 THEN RAISE EXCEPTION 'could not clone menu_items'; END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (0,'fixture: menu_item',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
    RAISE EXCEPTION 'PROOF 288 SETUP ABORT [menu_item]: %:%', SQLSTATE, SQLERRM;
  END;

  -- Service in v_org. services have title and slug (no name). (staging_schema.sql:13585-13601)
  -- services_pkey PRIMARY KEY (id) (16044); no UNIQUE on slug/org; slug CHECK regex (13600).
  BEGIN
    v_service := gen_random_uuid();
    INSERT INTO public.services
    SELECT (jsonb_populate_record(NULL::public.services,
             to_jsonb(s) || jsonb_build_object('id',v_service,'organizer_id',v_org,'title','ZZ POS Proof Service','slug','zz-pos-proof-service-'||left(v_service::text,8)))).*
    FROM public.services s WHERE s.organizer_id = v_org LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      INSERT INTO public.services
      SELECT (jsonb_populate_record(NULL::public.services,
               to_jsonb(s) || jsonb_build_object('id',v_service,'organizer_id',v_org,'title','ZZ POS Proof Service','slug','zz-pos-proof-service-'||left(v_service::text,8)))).*
      FROM public.services s LIMIT 1;
      GET DIAGNOSTICS v_n = ROW_COUNT;
    END IF;
    IF v_n <> 1 THEN RAISE EXCEPTION 'could not clone services'; END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (0,'fixture: service',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
    RAISE EXCEPTION 'PROOF 288 SETUP ABORT [service]: %:%', SQLSTATE, SQLERRM;
  END;

  -- Vehicle in v_biz/v_org. vehicles UNIQUE (business_id, license_plate) (db/migration_224_rental_fleet_schema.sql:92).
  -- PK (id) (224:75); FKs organizer_id->organizers, business_id->businesses, category_id->vehicle_categories, branch_id->business_branches (224:76-79).
  BEGIN
    v_vehicle := gen_random_uuid();
    INSERT INTO public.vehicles
    SELECT (jsonb_populate_record(NULL::public.vehicles,
             to_jsonb(v) || jsonb_build_object('id',v_vehicle,'business_id',v_biz,'organizer_id',v_org,'license_plate','ZZP-'||left(replace(v_vehicle::text,'-',''),8)))).*
    FROM public.vehicles v WHERE v.business_id = v_biz LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      INSERT INTO public.vehicles
      SELECT (jsonb_populate_record(NULL::public.vehicles,
               to_jsonb(v) || jsonb_build_object('id',v_vehicle,'business_id',v_biz,'organizer_id',v_org,'license_plate','ZZP-'||left(replace(v_vehicle::text,'-',''),8)))).*
      FROM public.vehicles v LIMIT 1;
      GET DIAGNOSTICS v_n = ROW_COUNT;
    END IF;
    IF v_n <> 1 THEN RAISE EXCEPTION 'could not clone vehicles'; END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (0,'fixture: vehicle',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
    RAISE EXCEPTION 'PROOF 288 SETUP ABORT [vehicle]: %:%', SQLSTATE, SQLERRM;
  END;

  -- Second temp business (organizer_id NULL) with own location, item, product for "other business" cases
  BEGIN
    v_biz2 := gen_random_uuid();
    INSERT INTO public.businesses
    SELECT (jsonb_populate_record(NULL::public.businesses,
             to_jsonb(b) || jsonb_build_object('id',v_biz2,'organizer_id',NULL,'name','ZZ POS Proof Biz2 '||left(v_biz2::text,8),'slug','zz-pos-proof-biz2-'||left(v_biz2::text,8)))).*
    FROM public.businesses b WHERE b.id = v_biz LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN RAISE EXCEPTION 'could not clone businesses for biz2'; END IF;

    v_loc2 := gen_random_uuid();
    INSERT INTO public.inventory_locations
    SELECT (jsonb_populate_record(NULL::public.inventory_locations,
             to_jsonb(l) || jsonb_build_object('id',v_loc2,'business_id',v_biz2,'branch_id',NULL,'name','ZZ POS Proof Loc2','is_default',false,'status','active'))).*
    FROM public.inventory_locations l WHERE l.id = v_loc LIMIT 1;
    v_item2 := gen_random_uuid();
    INSERT INTO public.inventory_items
    SELECT (jsonb_populate_record(NULL::public.inventory_items,
             to_jsonb(i) || jsonb_build_object('id',v_item2,'business_id',v_biz2,'name','ZZ POS Proof Item2','sku',NULL,'is_active',true))).*
    FROM public.inventory_items i WHERE i.id = v_item LIMIT 1;
    v_product2 := gen_random_uuid();
    INSERT INTO public.products (id, owner_id, business_id, name, slug, description)
    VALUES (v_product2, v_owner, v_biz2, 'ZZ POS Proof Product2', 'zz-pos-proof-product2-'||left(v_product2::text,8), 'proof fixture row, rolled back at the end of the test');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (0,'fixture: biz2/products/loc/item',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
    RAISE EXCEPTION 'PROOF 288 SETUP ABORT [biz2]: %:%', SQLSTATE, SQLERRM;
  END;

  -- Second organizer for wrong-tenant menu/service/vehicle cases
  BEGIN
    SELECT o.id INTO v_org2 FROM public.organizers o WHERE o.id <> v_org LIMIT 1;
    IF v_org2 IS NULL THEN RAISE EXCEPTION 'no second organizer found for wrong-tenant cases'; END IF;

    SELECT ms.id INTO v_sec2 FROM public.menu_sections ms WHERE ms.organizer_id = v_org2 ORDER BY ms.created_at DESC NULLS LAST, ms.id DESC LIMIT 1;
    IF v_sec2 IS NULL THEN
      v_sec2 := gen_random_uuid();
      INSERT INTO public.menu_sections
      SELECT (jsonb_populate_record(NULL::public.menu_sections,
               to_jsonb(ms) || jsonb_build_object('id',v_sec2,'organizer_id',v_org2,'name','ZZ POS Proof Section2','description','proof fixture row, rolled back at the end of the test','position',0,'is_active',true))).*
      FROM public.menu_sections ms LIMIT 1;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN RAISE EXCEPTION 'could not clone menu_sections for v_org2'; END IF;
    END IF;
    v_menu2 := gen_random_uuid();
    INSERT INTO public.menu_items
    SELECT (jsonb_populate_record(NULL::public.menu_items,
             to_jsonb(m) || jsonb_build_object('id',v_menu2,'organizer_id',v_org2,'section_id',v_sec2,'name','ZZ POS Proof Menu2'))).*
    FROM public.menu_items m WHERE m.id = v_menu LIMIT 1;

    v_service2 := gen_random_uuid();
    INSERT INTO public.services
    SELECT (jsonb_populate_record(NULL::public.services,
             to_jsonb(s) || jsonb_build_object('id',v_service2,'organizer_id',v_org2,'title','ZZ POS Proof Service2','slug','zz-pos-proof-service2-'||left(v_service2::text,8)))).*
    FROM public.services s WHERE s.id = v_service LIMIT 1;

    v_vehicle2 := gen_random_uuid();
    INSERT INTO public.vehicles
    SELECT (jsonb_populate_record(NULL::public.vehicles,
             to_jsonb(v) || jsonb_build_object('id',v_vehicle2,'business_id',v_biz2,'organizer_id',v_org2,'license_plate','ZZP-'||left(replace(v_vehicle2::text,'-',''),8)))).*
    FROM public.vehicles v WHERE v.id = v_vehicle LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (0,'fixture: wrong-tenant sources',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
    RAISE EXCEPTION 'PROOF 288 SETUP ABORT [wrong-tenant sources]: %:%', SQLSTATE, SQLERRM;
  END;

  -- ===== CASES =====
  -- 1-3: manager can upsert settings and link
  PERFORM public.zz_expect(1,'manager upserts settings',v_manager,'authenticated',
    format('SELECT public.pos_upsert_settings(%L::uuid,%L::text,false,0,NULL::text,NULL::text,false,false)',v_biz,'USD'),'OK');
  INSERT INTO _proof VALUES (2,'settings row exists after manager upsert',
    EXISTS (SELECT 1 FROM public.pos_settings WHERE business_id=v_biz AND currency='USD'),
    COALESCE((SELECT currency FROM public.pos_settings WHERE business_id=v_biz),'missing'));
  PERFORM public.zz_expect(3,'manager upserts tracked product link',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'product',v_product,v_item,v_loc),'OK');

  -- 4-5: cashier sees exact link count
  SELECT count(*) INTO v_count FROM public.pos_sellable_inventory_links WHERE business_id=v_biz;
  INSERT INTO _proof VALUES (4,'cashier visible link count equals exact real count',
    public.zz_count(v_cashier,'authenticated',format('SELECT count(*) FROM public.pos_sellable_inventory_links WHERE business_id=%L::uuid',v_biz)) = v_count,
    'expected='||v_count||' got='||public.zz_count(v_cashier,'authenticated',format('SELECT count(*) FROM public.pos_sellable_inventory_links WHERE business_id=%L::uuid',v_biz)));
  INSERT INTO _proof VALUES (5,'cashier link count is deterministic (>=1 after setup)',v_count>=1,'count='||v_count);

  -- 6-7: cashier cannot write
  PERFORM public.zz_expect(6,'cashier cannot upsert settings',v_cashier,'authenticated',
    format('SELECT public.pos_upsert_settings(%L::uuid,%L::text,false,0,NULL::text,NULL::text,false,false)',v_biz,'USD'),'42501:pos_forbidden');
  PERFORM public.zz_expect(7,'cashier cannot upsert link',v_cashier,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'product',v_product,v_item,v_loc),'42501:pos_forbidden');

  -- 8-9: no-access sees 0 rows
  INSERT INTO _proof VALUES (8,'no-access sees 0 settings rows via RLS (direct count)',
    public.zz_count(v_outsider,'authenticated',format('SELECT count(*) FROM public.pos_settings WHERE business_id=%L::uuid',v_biz)) = 0,
    'count='||public.zz_count(v_outsider,'authenticated',format('SELECT count(*) FROM public.pos_settings WHERE business_id=%L::uuid',v_biz)));
  INSERT INTO _proof VALUES (9,'no-access sees 0 link rows via RLS (direct count)',
    public.zz_count(v_outsider,'authenticated',format('SELECT count(*) FROM public.pos_sellable_inventory_links WHERE business_id=%L::uuid',v_biz)) = 0,
    'count='||public.zz_count(v_outsider,'authenticated',format('SELECT count(*) FROM public.pos_sellable_inventory_links WHERE business_id=%L::uuid',v_biz)));

  -- 10-11: anon denied
  PERFORM public.zz_expect(10,'anon cannot select settings',NULL,'anon',
    format('SELECT count(*) FROM public.pos_settings WHERE business_id=%L::uuid',v_biz),'42501:%');
  PERFORM public.zz_expect(11,'anon cannot call pos_upsert_settings',NULL,'anon',
    format('SELECT public.pos_upsert_settings(%L::uuid,%L::text,false,0,NULL::text,NULL::text,false,false)',v_biz,'USD'),'42501:%');

  -- 12-15: each source type accepted
  PERFORM public.zz_expect(12,'menu_item source accepted',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'menu_item',v_menu,v_item,v_loc),'OK');
  PERFORM public.zz_expect(13,'service source accepted',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'service',v_service,v_item,v_loc),'OK');
  PERFORM public.zz_expect(14,'rental_item source accepted',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'rental_item',v_vehicle,v_item,v_loc),'OK');
  PERFORM public.zz_expect(15,'inventory_item self-link accepted',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'inventory_item',v_item,v_item,v_loc),'OK');

  -- 16-19: wrong-tenant refusals
  PERFORM public.zz_expect(16,'wrong-tenant product refused',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'product',v_product2,v_item,v_loc),'23514:pos_link_source_not_found');
  PERFORM public.zz_expect(17,'wrong-tenant menu_item refused',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'menu_item',v_menu2,v_item,v_loc),'23514:pos_link_source_not_found');
  PERFORM public.zz_expect(18,'wrong-tenant service refused',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'service',v_service2,v_item,v_loc),'23514:pos_link_source_not_found');
  PERFORM public.zz_expect(19,'wrong-tenant vehicle refused',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'rental_item',v_vehicle2,v_item,v_loc),'23514:pos_link_source_not_found');

  -- 20-21: tracked/untracked CHECK violations as postgres (guard sees real source rows)
  PERFORM public.zz_expect(20,'tracked missing item/location hits CHECK (postgres)',NULL,'postgres',
    format($sql$INSERT INTO public.pos_sellable_inventory_links(business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked) VALUES (%L::uuid,'product',%L::uuid,NULL,%L::uuid,true)$sql$,v_biz,v_product,v_loc),
    '23514:%');
  PERFORM public.zz_expect(21,'untracked with item/location hits CHECK (postgres)',NULL,'postgres',
    format($sql$INSERT INTO public.pos_sellable_inventory_links(business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked) VALUES (%L::uuid,'product',%L::uuid,%L::uuid,%L::uuid,false)$sql$,v_biz,v_product,v_item,v_loc),
    '23514:%');

  -- 22-23: other-business item/location refused by composite FK
  PERFORM public.zz_expect(22,'other-business item refused by composite FK',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'product',v_product,v_item2,v_loc),'23503:%');
  PERFORM public.zz_expect(23,'other-business location refused by RPC precheck',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'product',v_product,v_item,v_loc2),'23514:pos_link_location_archived');

  -- 24-25: immutable source/business as postgres
  PERFORM public.zz_expect(24,'update source_id refused (postgres)',NULL,'postgres',
    format($sql$UPDATE public.pos_sellable_inventory_links SET source_id=%L::uuid WHERE business_id=%L::uuid AND source_type='product' AND source_id=%L::uuid$sql$,v_menu,v_biz,v_product),
    '23514:pos_link_immutable');
  PERFORM public.zz_expect(25,'update business_id refused (postgres)',NULL,'postgres',
    format($sql$UPDATE public.pos_sellable_inventory_links SET business_id=%L::uuid WHERE business_id=%L::uuid AND source_type='product' AND source_id=%L::uuid$sql$,v_biz2,v_biz,v_product),
    '23514:pos_link_immutable');

  -- 26: audit actor equals caller
  INSERT INTO _proof VALUES (26,'audit actor equals manager for settings upsert',
    EXISTS (SELECT 1 FROM public.pos_audit_logs WHERE business_id=v_biz AND event_type='pos.settings.upsert' AND actor_user_id=v_manager),
    COALESCE((SELECT actor_user_id::text FROM public.pos_audit_logs WHERE business_id=v_biz AND event_type='pos.settings.upsert' ORDER BY occurred_at DESC LIMIT 1),'none'));

  -- 27-29.1: privilege denial + owner trigger proofs
  SELECT count(*) INTO v_count FROM public.pos_audit_logs WHERE business_id=v_biz;
  IF v_count = 0 THEN
    INSERT INTO _proof VALUES (27,'audit row precondition for trigger cases',false,'FAIL: no audit rows for v_biz; cannot prove trigger');
    INSERT INTO _proof VALUES (27.1,'audit update blocked by trigger as owner',false,'FAIL: precondition failed');
    INSERT INTO _proof VALUES (28,'audit delete denied for authenticated (privilege)',false,'FAIL: precondition failed');
    INSERT INTO _proof VALUES (28.1,'audit delete blocked by trigger as owner (business exists)',false,'FAIL: precondition failed');
  ELSE
    PERFORM public.zz_expect(27,'audit update denied for authenticated (privilege)',v_manager,'authenticated',
      format($sql$UPDATE public.pos_audit_logs SET event_type='tampered' WHERE business_id=%L::uuid$sql$,v_biz),'42501:%');
    PERFORM public.zz_expect(27.1,'audit update blocked by trigger as owner',NULL,'postgres',
      format($sql$UPDATE public.pos_audit_logs SET event_type='tampered' WHERE business_id=%L::uuid AND EXISTS (SELECT 1 FROM public.businesses WHERE id=%L::uuid)$sql$,v_biz,v_biz),
      '42501:pos_audit_immutable');
    PERFORM public.zz_expect(28,'audit delete denied for authenticated (privilege)',v_manager,'authenticated',
      format($sql$DELETE FROM public.pos_audit_logs WHERE business_id=%L::uuid$sql$,v_biz),'42501:%');
    PERFORM public.zz_expect(28.1,'audit delete blocked by trigger as owner (business exists)',NULL,'postgres',
      format($sql$DELETE FROM public.pos_audit_logs WHERE business_id=%L::uuid AND EXISTS (SELECT 1 FROM public.businesses WHERE id=%L::uuid)$sql$,v_biz,v_biz),
      '42501:pos_audit_immutable');
  END IF;
  PERFORM public.zz_expect(29,'audit truncate denied for service_role (privilege)',NULL,'service_role',
    'TRUNCATE TABLE public.pos_audit_logs','42501:%');
  PERFORM public.zz_expect(29.1,'audit truncate blocked by trigger as owner',NULL,'postgres',
    'TRUNCATE TABLE public.pos_audit_logs','42501:pos_audit_immutable');

  -- 30-32: bad currency/tax/country
  PERFORM public.zz_expect(30,'bad currency refused',v_manager,'authenticated',
    format('SELECT public.pos_upsert_settings(%L::uuid,%L::text,false,0,NULL::text,NULL::text,false,false)',v_biz,'ZZZ'),'23514:pos_bad_currency');
  PERFORM public.zz_expect(31,'bad tax rate refused',v_manager,'authenticated',
    format('SELECT public.pos_upsert_settings(%L::uuid,%L::text,false,10001,NULL::text,NULL::text,false,false)',v_biz,'USD'),'23514:pos_bad_tax_rate');
  PERFORM public.zz_expect(32,'bad country refused',v_manager,'authenticated',
    format('SELECT public.pos_upsert_settings(%L::uuid,%L::text,false,0,NULL::text,%L::text,false,false)',v_biz,'USD','USA'),'23514:pos_bad_country');

  -- 33-35: core not executable by client roles
  INSERT INTO _proof VALUES (33,'core not executable by anon',
    NOT has_function_privilege('anon','public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)','EXECUTE'),'');
  INSERT INTO _proof VALUES (34,'core not executable by authenticated',
    NOT has_function_privilege('authenticated','public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)','EXECUTE'),'');
  INSERT INTO _proof VALUES (35,'core not executable by service_role',
    NOT has_function_privilege('service_role','public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)','EXECUTE'),'');

  -- 36: business cascade delete allows audit row deletion
  BEGIN
    v_biz_tmp := gen_random_uuid(); v_loc_tmp := gen_random_uuid(); v_item_tmp := gen_random_uuid();
    INSERT INTO public.businesses
    SELECT (jsonb_populate_record(NULL::public.businesses,
             to_jsonb(b) || jsonb_build_object('id',v_biz_tmp,'organizer_id',NULL,'name','ZZ POS Proof Cascade '||left(v_biz_tmp::text,8),'slug','zz-pos-proof-cascade-'||left(v_biz_tmp::text,8)))).*
    FROM public.businesses b WHERE b.id=v_biz LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      INSERT INTO _proof VALUES (36,'business cascade delete removes settings/links/audit rows',false,'FAIL: could not clone businesses row');
    ELSE
      INSERT INTO public.inventory_locations
      SELECT (jsonb_populate_record(NULL::public.inventory_locations,
               to_jsonb(l) || jsonb_build_object('id',v_loc_tmp,'business_id',v_biz_tmp,'branch_id',NULL,'name','ZZ POS Proof Cascade Loc','is_default',false,'status','active'))).*
      FROM public.inventory_locations l WHERE l.id=v_loc LIMIT 1;
      INSERT INTO public.inventory_items
      SELECT (jsonb_populate_record(NULL::public.inventory_items,
               to_jsonb(i) || jsonb_build_object('id',v_item_tmp,'business_id',v_biz_tmp,'name','ZZ POS Proof Cascade Item','sku',NULL,'is_active',true))).*
      FROM public.inventory_items i WHERE i.id=v_item LIMIT 1;
      INSERT INTO public.pos_settings (business_id,currency) VALUES (v_biz_tmp,'USD');
      INSERT INTO public.pos_sellable_inventory_links (business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked)
      VALUES (v_biz_tmp,'inventory_item',v_item_tmp,v_item_tmp,v_loc_tmp,true);
      INSERT INTO public.pos_audit_logs (business_id,event_type,details) VALUES (v_biz_tmp,'proof.cascade','{"via":"proof"}'::jsonb);
      DELETE FROM public.businesses WHERE id=v_biz_tmp;
      INSERT INTO _proof VALUES (36,'business cascade delete removes settings/links/audit rows',
        NOT EXISTS (SELECT 1 FROM public.pos_settings WHERE business_id=v_biz_tmp)
        AND NOT EXISTS (SELECT 1 FROM public.pos_sellable_inventory_links WHERE business_id=v_biz_tmp)
        AND NOT EXISTS (SELECT 1 FROM public.pos_audit_logs WHERE business_id=v_biz_tmp),
        'cascade delete');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (36,'business cascade delete removes settings/links/audit rows',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
  END;

  ALTER TABLE public.businesses DISABLE TRIGGER trg_businesses_link_organizer;
  -- 37-38: NULL organizer_id guard - use REAL temp menu_item row (v_menu in v_org).
  -- Guard order (288): pos_upsert_sellable_link checks (a) caller permission 543-546 before INSERT;
  -- pos_sellable_link_guard checks (b) NULL organizer for menu_item/service/rental_item 213-216
  -- before (c) source existence 218-254. Therefore expected hint is pos_business_no_organizer.
  -- trg_businesses_link_organizer BEFORE INSERT (staging_schema 19703; trg_link_business_organizer 5743-5752)
  -- sets NEW.organizer_id := ensure_business_organizer(NEW) when NULL; disabled here (proof-only, rolled back).
  BEGIN
    v_biz_tmp := gen_random_uuid();
    INSERT INTO public.businesses
    SELECT (jsonb_populate_record(NULL::public.businesses,
             to_jsonb(b) || jsonb_build_object('id',v_biz_tmp,'organizer_id',NULL,'name','ZZ POS Proof NoOrg '||left(v_biz_tmp::text,8),'slug','zz-pos-proof-noorg-'||left(v_biz_tmp::text,8)))).*
    FROM public.businesses b WHERE b.id=v_biz LIMIT 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      INSERT INTO _proof VALUES (37,'NULL organizer_id + menu_item raises pos_business_no_organizer (service_role)',false,'FAIL: could not clone business');
      INSERT INTO _proof VALUES (38,'NULL organizer_id + menu_item raises pos_business_no_organizer (manager)',false,'FAIL: could not clone business');
    ELSE
      DECLARE
        v_r text; v_org_tmp text;
      BEGIN
        v_r := public.zz_try(NULL,'service_role',
          format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,NULL::uuid,NULL::uuid,false)',v_biz_tmp,'menu_item',v_menu));
        SELECT COALESCE(organizer_id::text,'NULL') INTO v_org_tmp FROM public.businesses WHERE id=v_biz_tmp;
        INSERT INTO _proof VALUES (37,'NULL organizer_id + menu_item raises pos_business_no_organizer (service_role)',
          v_r LIKE '23514:pos_business_no_organizer%', v_r || ' | biz_tmp.organizer_id=' || v_org_tmp);
      END;
      -- 38: authenticated manager with staff permission on v_biz_tmp
      v_mgr_sm := gen_random_uuid();
      INSERT INTO public.staff_members
      SELECT (jsonb_populate_record(NULL::public.staff_members,
               to_jsonb(sm) || jsonb_build_object('id',v_mgr_sm,'business_id',v_biz_tmp,'auth_user_id',v_manager,'branch_id',NULL,'status','active','all_branches',true))).*
      FROM public.staff_members sm LIMIT 1;
      INSERT INTO public.staff_member_roles (staff_member_id,business_id,role_id,is_active) VALUES (v_mgr_sm,v_biz_tmp,v_mgr_role,true) ON CONFLICT DO NOTHING;
      DECLARE
        v_r text; v_org_tmp text;
      BEGIN
        v_r := public.zz_try(v_manager,'authenticated',
          format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,NULL::uuid,NULL::uuid,false)',v_biz_tmp,'menu_item',v_menu));
        SELECT COALESCE(organizer_id::text,'NULL') INTO v_org_tmp FROM public.businesses WHERE id=v_biz_tmp;
        INSERT INTO _proof VALUES (38,'NULL organizer_id + menu_item raises pos_business_no_organizer (manager)',
          v_r LIKE '23514:pos_business_no_organizer%', v_r || ' | biz_tmp.organizer_id=' || v_org_tmp);
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _proof VALUES (37,'NULL organizer_id + menu_item raises pos_business_no_organizer (service_role)',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
    INSERT INTO _proof VALUES (38,'NULL organizer_id + menu_item raises pos_business_no_organizer (manager)',false,'FAIL: '||SQLSTATE||':'||SQLERRM);
  END;

  ALTER TABLE public.businesses ENABLE TRIGGER trg_businesses_link_organizer;
  -- 39-44: extra guards / invariants
  PERFORM public.zz_expect(39,'untracked link accepted when allowed',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,NULL::uuid,NULL::uuid,false)',v_biz,'product',v_product),
    'OK');
  -- inventory_locations status CHECK: ('active','archived') (db/migration_268_inventory_foundation.sql:62)
  -- trg_inventory_locations_archive_guard BEFORE UPDATE ON public.inventory_locations
  --   -> inventory_guard_location_archive() (db/migration_269_inventory_transfers.sql:15-34,39-40)
  -- Guard blocks archiving default location or location with stock; v_loc has no stock, not default.
  PERFORM public.zz_expect(40,'archive location (postgres, real status value)',NULL,'postgres',
    format($sql$UPDATE public.inventory_locations SET status='archived' WHERE id=%L::uuid$sql$,v_loc),'OK');
  PERFORM public.zz_expect(41,'tracked link refused when default location archived',v_manager,'authenticated',
    format('SELECT public.pos_upsert_sellable_link(%L::uuid,%L::text,%L::uuid,%L::uuid,%L::uuid,true)',v_biz,'menu_item',v_menu,v_item,v_loc),
    '23514:pos_link_location_archived');
  PERFORM public.zz_expect(42,'reactivate location to active (postgres)',NULL,'postgres',
    format($sql$UPDATE public.inventory_locations SET status='active' WHERE id=%L::uuid$sql$,v_loc),'OK');
  PERFORM public.zz_expect(43,'manager can unlink sellable',v_manager,'authenticated',
    format('SELECT public.pos_unlink_sellable(%L::uuid,%L::text,%L::uuid)',v_biz,'product',v_product),'OK');
  PERFORM public.zz_expect(23.1,'other-business location refused by composite FK (direct insert)',NULL,'postgres',
    format($sql$INSERT INTO public.pos_sellable_inventory_links(business_id,source_type,source_id,inventory_item_id,default_location_id,is_tracked) VALUES (%L::uuid,'product',%L::uuid,%L::uuid,%L::uuid,true)$sql$,v_biz,v_product,v_item,v_loc2),
    '23503:%');
  INSERT INTO _proof VALUES (44,'unlink removed link row',
    NOT EXISTS (SELECT 1 FROM public.pos_sellable_inventory_links WHERE business_id=v_biz AND source_type='product' AND source_id=v_product),
    CASE WHEN EXISTS (SELECT 1 FROM public.pos_sellable_inventory_links WHERE business_id=v_biz AND source_type='product' AND source_id=v_product) THEN 'still exists' ELSE 'deleted' END);

  SELECT count(*) FILTER (WHERE ok), count(*) INTO v_pass, v_total FROM _proof;
  SELECT string_agg(format('%s %s | %s | %s', CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END, lpad(n::text,4), name, COALESCE(detail,'')), E'\n' ORDER BY n)
    INTO v_txt FROM _proof;
  RAISE EXCEPTION 'PROOF 288: % of % passed (everything rolled back)%', v_pass, v_total, chr(10) || v_txt;
END
$proof$;
