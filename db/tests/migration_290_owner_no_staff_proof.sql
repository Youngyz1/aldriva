-- db/tests/migration_290_owner_no_staff_proof.sql
-- READ-ONLY proof: a businesses.owner_id user with NO staff_members row and NO
-- entity_members row can run the POS product import end to end, and a stranger
-- cannot.
--
-- No schema change, no persistent data. There is no explicit transaction control
-- statement in this file: the whole proof is one DO block, and it ends by
-- raising an exception. That exception aborts the DO block's implicit
-- transaction, so every fixture row and every helper function is undone, while
-- the exception message carries the full PASS/FAIL list into the Supabase SQL
-- Editor's error output.
--
-- Run as postgres in the Supabase SQL Editor on a database where migrations
-- 249 (staff_has_permission), 268 (inventory_can_manage), 289 (staging RPCs)
-- and 290 (commit RPC) are applied.
--
-- Harness copied from db/tests/migration_290_proof.sql:
--   * temp _proof table and zz_check / zz_try / zz_val / zz_expect helpers
--   * authenticated impersonation via request.jwt.claims +
--     request.jwt.claim.sub + SET LOCAL ROLE, then reset
--   * PASS/FAIL aggregation and one final RAISE EXCEPTION (the same reporting
--     mechanism as the 290 proof: the message lists every check and the
--     exception itself rolls everything back)
-- Deliberate differences:
--   * No zz_mkbatch / zz_mkrow fixture helpers: batches and rows are created
--     through the REAL pos_import_create_batch and pos_import_stage_rows RPCs,
--     which is exactly what this proof must exercise.
--
-- Cases 1 to 5 are STRICT. Cases 6a, 6b, 6c and 6d are INFORMATIONAL: they
-- record the real outcome for a menu_item row committed by an owner with no
-- organizer membership and never fail.

DO $proof$
DECLARE
  v_pass int := 0;
  v_total int := 0;
  v_txt text;

  v_org uuid := gen_random_uuid();
  v_org_owner uuid := gen_random_uuid();
  v_biz uuid := gen_random_uuid();
  v_branch uuid := gen_random_uuid();
  v_loc uuid := gen_random_uuid();
  v_u_owner uuid := gen_random_uuid();
  v_u_stranger uuid := gen_random_uuid();
  v_sec uuid := gen_random_uuid();

  v_sha text;
  v_t text;
  v_c bigint;
  v_batch uuid;
  v_rows jsonb;

  v_msg text;
  v_err_text text;
  v_err_ctx text;
  v_unexpected text;
BEGIN
  -- -------------------------------------------------------------------------
  -- 0) Preconditions: the RPCs and helpers this proof calls must exist.
  -- -------------------------------------------------------------------------
  IF to_regprocedure('public.staff_has_permission(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public.inventory_can_manage(uuid,uuid)') IS NULL
     OR to_regprocedure('public.pos_import_create_batch(uuid,uuid,uuid,text,text,integer,jsonb)') IS NULL
     OR to_regprocedure('public.pos_import_stage_rows(uuid,jsonb,jsonb)') IS NULL
     OR to_regprocedure('public.pos_import_set_status(uuid,text,jsonb)') IS NULL
     OR to_regprocedure('public.pos_import_commit_chunk(uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'PROOF 290-OWNER-NO-STAFF SETUP ABORT: required helpers or POS import RPCs are missing';
  END IF;

  CREATE TEMP TABLE _proof (n numeric, name text, ok boolean, detail text) ON COMMIT DROP;

  -- Impersonation + execution helper: returns 'OK' or 'SQLSTATE:hint-or-message'.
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

  -- Impersonation + value helper: returns the single selected value, or
  -- 'ERR:SQLSTATE:hint-or-message'.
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

  -- -------------------------------------------------------------------------
  -- Fixture + cases. The block is guarded so an unexpected error still leaves
  -- a FAIL row in the report instead of losing it.
  -- -------------------------------------------------------------------------
  BEGIN
    -- Organizer A has its own owner user. U_OWNER is a DIFFERENT user.
    INSERT INTO auth.users (id, aud, role, email, created_at, updated_at) VALUES
      (v_org_owner, 'authenticated', 'authenticated',
       'zz290ons-orgowner-' || left(v_org_owner::text, 8) || '@example.invalid', now(), now()),
      (v_u_owner, 'authenticated', 'authenticated',
       'zz290ons-owner-' || left(v_u_owner::text, 8) || '@example.invalid', now(), now()),
      (v_u_stranger, 'authenticated', 'authenticated',
       'zz290ons-stranger-' || left(v_u_stranger::text, 8) || '@example.invalid', now(), now());

    INSERT INTO public.profiles (id, role, status) VALUES
      (v_org_owner, 'user', 'active'),
      (v_u_owner, 'user', 'active'),
      (v_u_stranger, 'user', 'active')
    ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, status = EXCLUDED.status;

    -- Inserting the organizer seeds an entity_members owner row for
    -- v_org_owner (migration 59). That user is NOT the test owner.
    INSERT INTO public.organizers (id, user_id, name, slug)
    VALUES (v_org, v_org_owner, 'ZZ290ONS Org', 'zz290ons-org-' || left(v_org::text, 8));

    INSERT INTO public.businesses (id, organizer_id, owner_id, name, slug, description, industry, category, status)
    VALUES (v_biz, v_org, v_u_owner, 'ZZ290ONS Biz', 'zz290ons-biz-' || left(v_biz::text, 8),
            'Proof business for a business owner with no staff row', 'retail', 'general', 'active');

    INSERT INTO public.business_branches (id, business_id, label, is_main, status)
    VALUES (v_branch, v_biz, 'ZZ290ONS Branch', false, 'active');

    INSERT INTO public.inventory_locations (id, business_id, branch_id, name, status)
    VALUES (v_loc, v_biz, v_branch, 'ZZ290ONS Location', 'active');

    INSERT INTO public.pos_settings (business_id, currency) VALUES (v_biz, 'USD')
    ON CONFLICT (business_id) DO UPDATE SET currency = EXCLUDED.currency;

    INSERT INTO public.menu_sections (id, organizer_id, name, is_active)
    VALUES (v_sec, v_org, 'Main', true);

    -- ---- Fixture evidence: U_OWNER really is a bare business owner ----------
    PERFORM public.zz_check('0a fixture: B1.owner_id is U_OWNER',
      (SELECT b.owner_id FROM public.businesses b WHERE b.id = v_biz) = v_u_owner,
      'owner_id=' || COALESCE((SELECT b.owner_id::text FROM public.businesses b WHERE b.id = v_biz), '<none>'));

    PERFORM public.zz_check('0b fixture: organizer A owner is a different user',
      (SELECT o.user_id FROM public.organizers o WHERE o.id = v_org) = v_org_owner
      AND v_org_owner <> v_u_owner,
      'organizer_user=' || COALESCE((SELECT o.user_id::text FROM public.organizers o WHERE o.id = v_org), '<none>'));

    SELECT count(*) INTO v_c FROM public.staff_members sm WHERE sm.auth_user_id = v_u_owner;
    PERFORM public.zz_check('0c fixture: U_OWNER has zero staff_members rows', v_c = 0,
      'staff_members=' || v_c::text);

    SELECT count(*) INTO v_c FROM public.entity_members em WHERE em.user_id = v_u_owner;
    PERFORM public.zz_check('0d fixture: U_OWNER has zero entity_members rows', v_c = 0,
      'entity_members=' || v_c::text);

    SELECT count(*) INTO v_c FROM public.staff_members sm WHERE sm.auth_user_id = v_u_stranger;
    PERFORM public.zz_check('0e fixture: U_STRANGER has zero staff_members rows', v_c = 0,
      'staff_members=' || v_c::text);

    SELECT count(*) INTO v_c FROM public.entity_members em WHERE em.user_id = v_u_stranger;
    PERFORM public.zz_check('0f fixture: U_STRANGER has zero entity_members rows', v_c = 0,
      'entity_members=' || v_c::text);

    -- -----------------------------------------------------------------------
    -- 1) staff_has_permission for pos.import.manage with NULL branch.
    -- -----------------------------------------------------------------------
    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT CASE WHEN public.staff_has_permission(%L::uuid, ''pos.import.manage'', NULL) THEN ''true'' ELSE ''false'' END',
      v_biz));
    PERFORM public.zz_check('1a staff_has_permission(B1,pos.import.manage,NULL) true for U_OWNER',
      v_t = 'true', 'returned=' || v_t);

    v_t := public.zz_val(v_u_stranger, 'authenticated', format(
      'SELECT CASE WHEN public.staff_has_permission(%L::uuid, ''pos.import.manage'', NULL) THEN ''true'' ELSE ''false'' END',
      v_biz));
    PERFORM public.zz_check('1b staff_has_permission(B1,pos.import.manage,NULL) false for U_STRANGER',
      v_t = 'false', 'returned=' || v_t);

    -- -----------------------------------------------------------------------
    -- 2) inventory_can_manage with NULL branch.
    -- -----------------------------------------------------------------------
    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT CASE WHEN public.inventory_can_manage(%L::uuid, NULL) THEN ''true'' ELSE ''false'' END',
      v_biz));
    PERFORM public.zz_check('2a inventory_can_manage(B1,NULL) true for U_OWNER',
      v_t = 'true', 'returned=' || v_t);

    v_t := public.zz_val(v_u_stranger, 'authenticated', format(
      'SELECT CASE WHEN public.inventory_can_manage(%L::uuid, NULL) THEN ''true'' ELSE ''false'' END',
      v_biz));
    PERFORM public.zz_check('2b inventory_can_manage(B1,NULL) false for U_STRANGER',
      v_t = 'false', 'returned=' || v_t);

    -- -----------------------------------------------------------------------
    -- 3) U_OWNER runs the real import RPCs in order and commits one item.
    -- -----------------------------------------------------------------------
    v_sha := encode(sha256('290ons-inventory'::bytea), 'hex');
    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT public.pos_import_create_batch(%L::uuid, %L::uuid, %L::uuid, %L, %L, %s, %L::jsonb)::text',
      v_biz, v_branch, v_loc, 'owner-no-staff-inventory.csv', v_sha, 100, '{}'::jsonb));
    v_batch := NULL;
    IF v_t NOT LIKE 'ERR:%' THEN
      v_batch := (v_t::jsonb ->> 'batch_id')::uuid;
    END IF;
    PERFORM public.zz_check('3a U_OWNER pos_import_create_batch succeeds', v_batch IS NOT NULL, v_t);

    v_rows := jsonb_build_array(jsonb_build_object(
      'row_number', 1,
      'raw', jsonb_build_object('name', 'Owner No Staff', 'sku', 'ZZONS-1', 'unit', 'piece'),
      'normalized', jsonb_build_object('row_kind', 'inventory_item', 'name', 'Owner No Staff',
                                       'sku', 'ZZONS-1', 'unit', 'piece'),
      'status', 'valid'));

    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT public.pos_import_stage_rows(%L::uuid, %L::jsonb, %L::jsonb)::text',
      v_batch, v_rows, '[]'::jsonb));
    PERFORM public.zz_check('3b U_OWNER pos_import_stage_rows accepts one inventory row',
      (v_t NOT LIKE 'ERR:%')
      AND (CASE WHEN v_t LIKE 'ERR:%' THEN false ELSE (v_t::jsonb ->> 'rows_added') = '1' END),
      v_t);

    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT ''OK'' FROM (SELECT public.pos_import_set_status(%L::uuid, ''validated'', %L::jsonb)) s',
      v_batch, '{}'::jsonb));
    PERFORM public.zz_check('3c U_OWNER pos_import_set_status(validated) succeeds', v_t = 'OK', v_t);

    PERFORM public.zz_check('3d batch status is validated before commit',
      (SELECT b.status FROM public.pos_import_batches b WHERE b.id = v_batch) = 'validated',
      'status=' || COALESCE((SELECT b.status FROM public.pos_import_batches b WHERE b.id = v_batch), '<none>'));

    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT public.pos_import_commit_chunk(%L::uuid, 200)::text', v_batch));
    PERFORM public.zz_check('3e U_OWNER pos_import_commit_chunk reports committed',
      v_t NOT LIKE 'ERR:%'
      AND (position('"status": "committed"' in v_t) > 0 OR position('"status":"committed"' in v_t) > 0),
      v_t);

    PERFORM public.zz_check('3f committed inventory item exists',
      EXISTS (SELECT 1 FROM public.inventory_items i
               WHERE i.business_id = v_biz AND lower(btrim(i.sku)) = 'zzons-1'),
      'count=' || (SELECT count(*)::text FROM public.inventory_items i
                    WHERE i.business_id = v_biz AND lower(btrim(i.sku)) = 'zzons-1'));

    PERFORM public.zz_check('3g import row is committed',
      EXISTS (SELECT 1 FROM public.pos_import_rows r
               WHERE r.batch_id = v_batch AND r.status = 'committed'),
      'statuses=' || COALESCE((SELECT string_agg(r.status, ',') FROM public.pos_import_rows r
                                WHERE r.batch_id = v_batch), '<none>'));

    -- The import must have succeeded on owner_id alone, not by creating
    -- membership as a side effect.
    SELECT count(*) INTO v_c FROM public.staff_members sm WHERE sm.auth_user_id = v_u_owner;
    PERFORM public.zz_check('3h U_OWNER still has zero staff_members rows after import', v_c = 0,
      'staff_members=' || v_c::text);

    SELECT count(*) INTO v_c FROM public.entity_members em WHERE em.user_id = v_u_owner;
    PERFORM public.zz_check('3i U_OWNER still has zero entity_members rows after import', v_c = 0,
      'entity_members=' || v_c::text);

    -- -----------------------------------------------------------------------
    -- 4) U_STRANGER cannot create a batch for the same business.
    -- -----------------------------------------------------------------------
    v_sha := encode(sha256('290ons-stranger-create'::bytea), 'hex');
    PERFORM public.zz_expect(
      '4 U_STRANGER pos_import_create_batch refused with pos_forbidden',
      v_u_stranger, 'authenticated',
      format('SELECT public.pos_import_create_batch(%L::uuid, %L::uuid, %L::uuid, %L, %L, %s, %L::jsonb)',
             v_biz, v_branch, v_loc, 'stranger.csv', v_sha, 100, '{}'::jsonb),
      '42501:pos_forbidden');

    PERFORM public.zz_check('4b U_STRANGER create wrote no batch row',
      NOT EXISTS (SELECT 1 FROM public.pos_import_batches b
                   WHERE b.business_id = v_biz AND b.file_sha256 = v_sha),
      'sha=' || v_sha);

    -- -----------------------------------------------------------------------
    -- 5) A batch created by U_OWNER cannot be committed by U_STRANGER.
    -- -----------------------------------------------------------------------
    v_sha := encode(sha256('290ons-owner-batch-stranger-commit'::bytea), 'hex');
    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT public.pos_import_create_batch(%L::uuid, %L::uuid, %L::uuid, %L, %L, %s, %L::jsonb)::text',
      v_biz, v_branch, v_loc, 'owner-batch-stranger-commit.csv', v_sha, 100, '{}'::jsonb));
    v_batch := NULL;
    IF v_t NOT LIKE 'ERR:%' THEN
      v_batch := (v_t::jsonb ->> 'batch_id')::uuid;
    END IF;
    PERFORM public.zz_check('5a U_OWNER created the batch used for the stranger-commit case',
      v_batch IS NOT NULL, v_t);

    v_rows := jsonb_build_array(jsonb_build_object(
      'row_number', 1,
      'raw', jsonb_build_object('name', 'Owner Batch Stranger Commit', 'sku', 'ZZONS-2', 'unit', 'piece'),
      'normalized', jsonb_build_object('row_kind', 'inventory_item', 'name', 'Owner Batch Stranger Commit',
                                       'sku', 'ZZONS-2', 'unit', 'piece'),
      'status', 'valid'));

    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT public.pos_import_stage_rows(%L::uuid, %L::jsonb, %L::jsonb)::text',
      v_batch, v_rows, '[]'::jsonb));
    PERFORM public.zz_check('5b U_OWNER staged one row for the stranger-commit case',
      (v_t NOT LIKE 'ERR:%')
      AND (CASE WHEN v_t LIKE 'ERR:%' THEN false ELSE (v_t::jsonb ->> 'rows_added') = '1' END),
      v_t);

    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT ''OK'' FROM (SELECT public.pos_import_set_status(%L::uuid, ''validated'', %L::jsonb)) s',
      v_batch, '{}'::jsonb));
    PERFORM public.zz_check('5c batch validated by U_OWNER', v_t = 'OK', v_t);

    PERFORM public.zz_expect(
      '5d U_STRANGER pos_import_commit_chunk refused with pos_forbidden',
      v_u_stranger, 'authenticated',
      format('SELECT public.pos_import_commit_chunk(%L::uuid, 200)', v_batch),
      '42501:pos_forbidden');

    PERFORM public.zz_check('5e U_STRANGER commit created no inventory item',
      NOT EXISTS (SELECT 1 FROM public.inventory_items i
                   WHERE i.business_id = v_biz AND lower(btrim(i.sku)) = 'zzons-2'),
      'count=' || (SELECT count(*)::text FROM public.inventory_items i
                    WHERE i.business_id = v_biz AND lower(btrim(i.sku)) = 'zzons-2'));

    PERFORM public.zz_check('5f batch still validated and no row committed after stranger refusal',
      (SELECT b.status FROM public.pos_import_batches b WHERE b.id = v_batch) = 'validated'
      AND NOT EXISTS (SELECT 1 FROM public.pos_import_rows r
                       WHERE r.batch_id = v_batch AND r.status = 'committed'),
      'status=' || COALESCE((SELECT b.status FROM public.pos_import_batches b WHERE b.id = v_batch), '<none>')
      || ' rows=' || COALESCE((SELECT string_agg(r.status, ',') FROM public.pos_import_rows r
                                WHERE r.batch_id = v_batch), '<none>'));

    -- -----------------------------------------------------------------------
    -- 6) INFORMATIONAL: owner with no organizer membership imports a menu_item.
    --    Expected from the code: draft_incomplete + organizer_role_required.
    --    6a-6d only record the actual outcome in the detail column and always
    --    pass, so a menu-row setup problem can never fail the owner proof.
    -- -----------------------------------------------------------------------
    v_sha := encode(sha256('290ons-menu-informational'::bytea), 'hex');
    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT public.pos_import_create_batch(%L::uuid, %L::uuid, %L::uuid, %L, %L, %s, %L::jsonb)::text',
      v_biz, v_branch, v_loc, 'owner-menu-informational.csv', v_sha, 100, '{}'::jsonb));
    v_batch := NULL;
    IF v_t NOT LIKE 'ERR:%' THEN
      v_batch := (v_t::jsonb ->> 'batch_id')::uuid;
    END IF;
    PERFORM public.zz_check('6a INFORMATIONAL menu batch created by U_OWNER (actual outcome recorded)',
      TRUE,
      'batch_id=' || COALESCE(v_batch::text, '<none>') || ' | rpc=' || left(v_t, 300));

    v_rows := jsonb_build_array(jsonb_build_object(
      'row_number', 1,
      'raw', jsonb_build_object('name', 'Owner No Staff Menu', 'sku', 'ZZONS-MENU-1', 'unit', 'piece'),
      'normalized', jsonb_build_object('row_kind', 'menu_item', 'name', 'Owner No Staff Menu',
                                       'sku', 'ZZONS-MENU-1', 'unit', 'piece',
                                       'selling_price', '5.00', 'section', 'Main'),
      'status', 'valid'));

    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT public.pos_import_stage_rows(%L::uuid, %L::jsonb, %L::jsonb)::text',
      v_batch, v_rows, '[]'::jsonb));
    PERFORM public.zz_check('6b INFORMATIONAL menu row staged (actual outcome recorded)',
      TRUE,
      'rows_added=' || CASE WHEN v_t LIKE 'ERR:%' THEN '<n/a>'
                            ELSE COALESCE(v_t::jsonb ->> 'rows_added', '<none>') END
      || ' | rpc=' || left(v_t, 300));

    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT ''OK'' FROM (SELECT public.pos_import_set_status(%L::uuid, ''validated'', %L::jsonb)) s',
      v_batch, '{}'::jsonb));
    PERFORM public.zz_check('6c INFORMATIONAL menu batch validated (actual outcome recorded)',
      TRUE, 'rpc=' || left(v_t, 300));

    v_t := public.zz_val(v_u_owner, 'authenticated', format(
      'SELECT public.pos_import_commit_chunk(%L::uuid, 200)::text', v_batch));

    PERFORM public.zz_check(
      '6d INFORMATIONAL menu_item commit as owner without organizer membership (actual outcome recorded)',
      TRUE,
      'rpc=' || left(v_t, 300)
      || ' | batch_status=' || COALESCE((SELECT b.status FROM public.pos_import_batches b WHERE b.id = v_batch), '<none>')
      || ' | row_status=' || COALESCE((SELECT r.status FROM public.pos_import_rows r
                                        WHERE r.batch_id = v_batch ORDER BY r.row_number LIMIT 1), '<none>')
      || ' | draft_incomplete_fields=' || COALESCE((SELECT r.result ->> 'draft_incomplete_fields'
                                                      FROM public.pos_import_rows r
                                                     WHERE r.batch_id = v_batch ORDER BY r.row_number LIMIT 1), '<none>'));
  -- Nested block: on error, this subtransaction rolls back every fixture row and
  -- every _proof row inserted above, so the report keeps only the FAIL row the
  -- handler below adds. The error text and the PL/pgSQL line context are kept in
  -- v_unexpected and repeated in the final message.
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_text = MESSAGE_TEXT, v_err_ctx = PG_EXCEPTION_CONTEXT;
    v_unexpected := 'UNEXPECTED ERROR ' || SQLSTATE || ': ' || COALESCE(v_err_text, SQLERRM)
                    || E'\nCONTEXT: ' || COALESCE(v_err_ctx, '<none>');
    PERFORM public.zz_check('UNEXPECTED PROOF ERROR: ' || SQLSTATE, false,
      COALESCE(v_err_text, SQLERRM) || ' | context=' || COALESCE(v_err_ctx, '<none>'));
  END;

  -- -------------------------------------------------------------------------
  -- Report. Raised as an EXCEPTION, exactly like db/tests/migration_290_proof.sql:
  -- the message carries the whole PASS/FAIL list and the exception aborts the
  -- DO block's implicit transaction, so nothing persists.
  -- -------------------------------------------------------------------------
  SELECT count(*) FILTER (WHERE ok), count(*) INTO v_pass, v_total FROM _proof;
  SELECT string_agg(format('%s %s | %s | %s',
                           CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END,
                           lpad(n::text, 3), name, left(COALESCE(detail, ''), 300)), E'\n'
                    ORDER BY n)
    INTO v_txt FROM _proof;

  v_msg := format('PROOF 290-OWNER-NO-STAFF: %s of %s passed | result=%s',
                  v_pass, v_total,
                  CASE WHEN v_pass = v_total THEN 'PASS' ELSE 'FAIL' END)
           || E'\n' || COALESCE(v_txt, '<no checks recorded>')
           || CASE WHEN v_unexpected IS NOT NULL THEN E'\n' || v_unexpected ELSE '' END;

  RAISE EXCEPTION '%', v_msg;
END
$proof$;
