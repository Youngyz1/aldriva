-- migration_289_pos_import_staging_verification.sql
-- DRAFT ONLY. Read-only verification for migration 289, revision 2 (permanent fingerprint table,
-- 29 Nov 2026). Writes nothing. One result set: every row must show ok = true (false rows sort
-- first). detail shows the actual value for the checks that compare text, so a failing row can be
-- read without guessing. Grants are checked with has_function_privilege, has_table_privilege,
-- has_any_column_privilege and aclexplode.

WITH
tbl AS (
  SELECT unnest(ARRAY['pos_import_batches','pos_import_rows','pos_import_row_errors']) AS t
),
tbl_all AS (
  SELECT unnest(ARRAY['pos_import_batches','pos_import_rows','pos_import_row_errors','pos_import_committed_files']) AS t
),
fn_expected(sig, e_definer, e_anon, e_auth, e_svc, e_public, e_vol) AS (
  VALUES
    ('public.pos_import_require_user(uuid,uuid)',                              false, false, false, false, false, 'v'),
    ('public.pos_import_can_access(uuid,uuid)',                                true,  false, true,  false, false, 's'),
    ('public.pos_import_create_batch(uuid,uuid,uuid,text,text,integer,jsonb)', true,  false, true,  true,  false, 'v'),
    ('public.pos_import_stage_rows(uuid,jsonb,jsonb)',                         true,  false, true,  true,  false, 'v'),
    ('public.pos_import_set_status(uuid,text,jsonb)',                          true,  false, true,  true,  false, 'v'),
    ('public.pos_import_cancel_batch(uuid)',                                   true,  false, true,  true,  false, 'v'),
    ('public.pos_import_cleanup_expired_batch(uuid)',                          true,  false, false, true,  false, 'v')
),
fn AS (
  SELECT e.*, p.oid AS fn_oid, p.prokind, p.prosecdef, p.provolatile::text AS vol_actual,
         pg_get_userbyid(p.proowner) AS owner, p.proconfig, p.prosrc
    FROM fn_expected e
    LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.sig)
),
fk_expected(conname, tbl, cols, reftbl, refcols, deltype, setcols) AS (
  VALUES
    ('pos_import_batches_branch_fk',          'pos_import_batches',         ARRAY['branch_id','business_id'],  'business_branches',  ARRAY['id','business_id'], 'n', ARRAY['branch_id']),
    ('pos_import_batches_location_fk',        'pos_import_batches',         ARRAY['location_id','business_id'], 'inventory_locations', ARRAY['id','business_id'], 'n', ARRAY['location_id']),
    ('pos_import_rows_batch_business_fk',     'pos_import_rows',            ARRAY['batch_id','business_id'],   'pos_import_batches', ARRAY['id','business_id'], 'c', NULL::text[]),
    ('pos_import_rows_item_fk',               'pos_import_rows',            ARRAY['matched_inventory_item_id','business_id'], 'inventory_items', ARRAY['id','business_id'], 'n', ARRAY['matched_inventory_item_id']),
    ('pos_import_errors_batch_business_fk',   'pos_import_row_errors',      ARRAY['batch_id','business_id'],   'pos_import_batches', ARRAY['id','business_id'], 'c', NULL::text[]),
    ('pos_import_errors_row_fk',              'pos_import_row_errors',      ARRAY['row_id','business_id'],     'pos_import_rows',    ARRAY['id','business_id'], 'c', NULL::text[]),
    ('pos_import_committed_files_batch_fk',   'pos_import_committed_files', ARRAY['batch_id','business_id'],   'pos_import_batches', ARRAY['id','business_id'], 'n', ARRAY['batch_id'])
),
fk_actual AS (
  SELECT c.conname::text AS conname, rel.relname::text AS tbl, ref.relname::text AS reftbl,
         c.confdeltype::text AS deltype,
         (SELECT array_agg(a.attname::text ORDER BY k.ord)
            FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS cols,
         (SELECT array_agg(a.attname::text ORDER BY k.ord)
            FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
            JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum) AS refcols,
         (SELECT array_agg(a.attname::text ORDER BY k.ord)
            FROM unnest(c.confdelsetcols) WITH ORDINALITY AS k(attnum, ord)
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS setcols
    FROM pg_constraint c
    JOIN pg_class rel ON rel.oid = c.conrelid
    JOIN pg_namespace rn ON rn.oid = rel.relnamespace AND rn.nspname = 'public'
    JOIN pg_class ref ON ref.oid = c.confrelid
   WHERE c.contype = 'f' AND rel.relname IN (SELECT t FROM tbl_all)
),
chk_counts AS (
  SELECT rel.relname::text AS t, count(*) AS n
    FROM pg_constraint c
    JOIN pg_class rel ON rel.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = rel.relnamespace AND ns.nspname = 'public'
   WHERE c.contype = 'c' AND rel.relname IN (SELECT t FROM tbl_all)
   GROUP BY rel.relname
),
col_expected(tbl, cols, nn_cols) AS (
  VALUES
    ('pos_import_batches',
      ARRAY['id','business_id','branch_id','location_id','created_by','source_filename','file_sha256','file_size_bytes','row_count','status','source_type','currency','options','summary','error_report_path','storage_path','committed_at','expires_at','created_at','updated_at'],
      ARRAY['id','business_id','source_filename','file_sha256','file_size_bytes','row_count','status','source_type','currency','options','summary','expires_at','created_at','updated_at']),
    ('pos_import_rows',
      ARRAY['id','batch_id','business_id','row_number','raw','normalized','status','match_kind','matched_inventory_item_id','matched_sellable_id','result','created_at','updated_at'],
      ARRAY['id','batch_id','business_id','row_number','raw','normalized','status','result','created_at','updated_at']),
    ('pos_import_row_errors',
      ARRAY['id','batch_id','business_id','row_id','row_number','severity','field','code','message','created_at'],
      ARRAY['id','batch_id','business_id','row_number','severity','code','message','created_at']),
    ('pos_import_committed_files',
      ARRAY['id','business_id','file_sha256','batch_id','committed_by','first_committed_at','last_committed_at','commit_count'],
      ARRAY['id','business_id','file_sha256','first_committed_at','last_committed_at','commit_count'])
),
res AS (
  -- A. tables, RLS, table and column privileges
  SELECT 'tables_exist_4'::text AS check_name,
         ((SELECT count(*) FROM tbl_all WHERE to_regclass('public.' || t) IS NOT NULL) = 4) AS ok,
         NULL::text AS detail
  UNION ALL
  SELECT 'rls_enabled_4',
         (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relname IN (SELECT t FROM tbl_all) AND c.relrowsecurity) = 4,
         NULL
  UNION ALL
  SELECT 'no_client_write_privileges_incl_columns',
         NOT EXISTS (
           SELECT 1 FROM tbl,
                  unnest(ARRAY['anon','authenticated','service_role']) AS r,
                  unnest(ARRAY['INSERT','UPDATE','REFERENCES']) AS pr
            WHERE has_any_column_privilege(r, 'public.' || tbl.t, pr))
         AND NOT EXISTS (
           SELECT 1 FROM tbl,
                  unnest(ARRAY['anon','authenticated','service_role']) AS r,
                  unnest(ARRAY['DELETE','TRUNCATE','TRIGGER']) AS pr
            WHERE has_table_privilege(r, 'public.' || tbl.t, pr)),
         NULL
  UNION ALL
  SELECT 'no_PUBLIC_grants_on_tables',
         NOT EXISTS (
           SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
                  aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
            WHERE n.nspname = 'public' AND c.relname IN (SELECT t FROM tbl_all) AND a.grantee = 0),
         NULL
  UNION ALL
  SELECT 'anon_has_no_select_incl_columns',
         NOT EXISTS (SELECT 1 FROM tbl WHERE has_any_column_privilege('anon', 'public.' || t, 'SELECT')),
         NULL
  UNION ALL
  SELECT 'authenticated_and_service_role_can_select',
         NOT EXISTS (
           SELECT 1 FROM tbl, unnest(ARRAY['authenticated','service_role']) AS r
            WHERE NOT has_table_privilege(r, 'public.' || tbl.t, 'SELECT')),
         NULL
  UNION ALL
  SELECT 'fp_table_closed_to_all_client_roles',
         NOT EXISTS (
           SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r,
                  unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) AS pr
            WHERE has_any_column_privilege(r, 'public.pos_import_committed_files', pr))
         AND NOT EXISTS (
           SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r,
                  unnest(ARRAY['DELETE','TRUNCATE','TRIGGER']) AS pr
            WHERE has_table_privilege(r, 'public.pos_import_committed_files', pr)),
         NULL

  -- B. policies: names, command, role and USING condition (the fingerprint table has none)
  UNION ALL
  SELECT 'policies_exactly_3_select_authenticated',
         (SELECT count(*) FROM pg_policies
           WHERE schemaname = 'public' AND tablename IN (SELECT t FROM tbl_all)) = 3
         AND (SELECT count(*) FROM pg_policies
               WHERE schemaname = 'public' AND tablename IN (SELECT t FROM tbl_all)
                 AND cmd = 'SELECT' AND roles = '{authenticated}') = 3,
         NULL
  UNION ALL
  SELECT 'policy_names_exact',
         (SELECT array_agg(policyname::text ORDER BY policyname::text) FROM pg_policies
           WHERE schemaname = 'public' AND tablename IN (SELECT t FROM tbl_all))
           = ARRAY['pos_import_batches_select','pos_import_errors_select','pos_import_rows_select'],
         NULL
  UNION ALL
  SELECT 'policy_batches_using',
         COALESCE((SELECT p.qual ILIKE '%pos_import_can_access(business_id, location_id)%'
                          AND p.qual NOT ILIKE '%pos_can_manage%' AND p.with_check IS NULL
                     FROM pg_policies p
                    WHERE p.schemaname = 'public' AND p.tablename = 'pos_import_batches'
                      AND p.policyname = 'pos_import_batches_select'), false),
         (SELECT p.qual FROM pg_policies p
           WHERE p.schemaname = 'public' AND p.tablename = 'pos_import_batches'
             AND p.policyname = 'pos_import_batches_select')
  UNION ALL
  SELECT 'policy_rows_using',
         COALESCE((SELECT p.qual ILIKE '%pos_import_batches%' AND p.qual ILIKE '%batch_id%'
                          AND p.qual NOT ILIKE '%pos_can_manage%' AND p.with_check IS NULL
                     FROM pg_policies p
                    WHERE p.schemaname = 'public' AND p.tablename = 'pos_import_rows'
                      AND p.policyname = 'pos_import_rows_select'), false),
         (SELECT p.qual FROM pg_policies p
           WHERE p.schemaname = 'public' AND p.tablename = 'pos_import_rows'
             AND p.policyname = 'pos_import_rows_select')
  UNION ALL
  SELECT 'policy_errors_using',
         COALESCE((SELECT p.qual ILIKE '%pos_import_batches%' AND p.qual ILIKE '%batch_id%'
                          AND p.qual NOT ILIKE '%pos_can_manage%' AND p.with_check IS NULL
                     FROM pg_policies p
                    WHERE p.schemaname = 'public' AND p.tablename = 'pos_import_row_errors'
                      AND p.policyname = 'pos_import_errors_select'), false),
         (SELECT p.qual FROM pg_policies p
           WHERE p.schemaname = 'public' AND p.tablename = 'pos_import_row_errors'
             AND p.policyname = 'pos_import_errors_select')
  UNION ALL
  SELECT 'fp_table_has_no_policies',
         (SELECT count(*) FROM pg_policies
           WHERE schemaname = 'public' AND tablename = 'pos_import_committed_files') = 0,
         NULL

  -- C. columns and NOT NULL sets (all four tables)
  UNION ALL
  SELECT 'cols_' || e.tbl,
         (SELECT array_agg(c.column_name::text ORDER BY c.column_name::text)
            FROM information_schema.columns c
           WHERE c.table_schema = 'public' AND c.table_name::text = e.tbl)
         = (SELECT array_agg(x ORDER BY x) FROM unnest(e.cols) AS x),
         (SELECT array_agg(c.column_name::text ORDER BY c.column_name::text)::text
            FROM information_schema.columns c
           WHERE c.table_schema = 'public' AND c.table_name::text = e.tbl)
    FROM col_expected e
  UNION ALL
  SELECT 'notnull_' || e.tbl,
         (SELECT array_agg(c.column_name::text ORDER BY c.column_name::text)
            FROM information_schema.columns c
           WHERE c.table_schema = 'public' AND c.table_name::text = e.tbl AND c.is_nullable = 'NO')
         = (SELECT array_agg(x ORDER BY x) FROM unnest(e.nn_cols) AS x),
         (SELECT array_agg(c.column_name::text ORDER BY c.column_name::text)::text
            FROM information_schema.columns c
           WHERE c.table_schema = 'public' AND c.table_name::text = e.tbl AND c.is_nullable = 'NO')
    FROM col_expected e

  -- D. keys, uniques, checks, indexes, FKs overall
  UNION ALL
  SELECT 'pk_one_each_table_4',
         (SELECT count(*) FROM pg_constraint c
            JOIN pg_class rel ON rel.oid = c.conrelid
            JOIN pg_namespace ns ON ns.oid = rel.relnamespace AND ns.nspname = 'public'
           WHERE c.contype = 'p' AND rel.relname IN (SELECT t FROM tbl_all)) = 4,
         NULL
  UNION ALL
  SELECT 'unique_constraints_exact',
         (SELECT array_agg(c.conname::text ORDER BY c.conname::text) FROM pg_constraint c
            JOIN pg_class rel ON rel.oid = c.conrelid
            JOIN pg_namespace ns ON ns.oid = rel.relnamespace AND ns.nspname = 'public'
           WHERE c.contype = 'u' AND rel.relname IN (SELECT t FROM tbl_all))
         = ARRAY['pos_import_batches_id_business_key','pos_import_committed_files_business_sha_key','pos_import_rows_batch_row_unique','pos_import_rows_id_business_key'],
         (SELECT array_agg(c.conname::text ORDER BY c.conname::text)::text FROM pg_constraint c
            JOIN pg_class rel ON rel.oid = c.conrelid
            JOIN pg_namespace ns ON ns.oid = rel.relnamespace AND ns.nspname = 'public'
           WHERE c.contype = 'u' AND rel.relname IN (SELECT t FROM tbl_all))
  UNION ALL
  SELECT 'check_constraint_counts_12_6_5_3',
         COALESCE((SELECT n FROM chk_counts WHERE t = 'pos_import_batches') = 12, false)
         AND COALESCE((SELECT n FROM chk_counts WHERE t = 'pos_import_rows') = 6, false)
         AND COALESCE((SELECT n FROM chk_counts WHERE t = 'pos_import_row_errors') = 5, false)
         AND COALESCE((SELECT n FROM chk_counts WHERE t = 'pos_import_committed_files') = 3, false),
         (SELECT string_agg(t || '=' || n, ', ' ORDER BY t) FROM chk_counts)
  UNION ALL
  SELECT 'committed_at_check_exists',
         EXISTS (SELECT 1 FROM pg_constraint c
                  WHERE c.conrelid = to_regclass('public.pos_import_batches') AND c.contype = 'c'
                    AND c.conname = 'pos_import_batches_committed_at_check'),
         NULL
  UNION ALL
  SELECT 'row_size_checks_octet_length',
         (SELECT count(*) FROM pg_constraint c
           WHERE c.conrelid = to_regclass('public.pos_import_rows') AND c.contype = 'c'
             AND pg_get_constraintdef(c.oid) ILIKE '%octet_length%'
             AND pg_get_constraintdef(c.oid) ILIKE '%raw%') = 1
         AND (SELECT count(*) FROM pg_constraint c
               WHERE c.conrelid = to_regclass('public.pos_import_rows') AND c.contype = 'c'
                 AND pg_get_constraintdef(c.oid) ILIKE '%octet_length%'
                 AND pg_get_constraintdef(c.oid) ILIKE '%normalized%') = 1
         AND NOT EXISTS (SELECT 1 FROM pg_constraint c
                          WHERE c.conrelid = to_regclass('public.pos_import_rows') AND c.contype = 'c'
                            AND pg_get_constraintdef(c.oid) ILIKE '%pg_column_size%'),
         (SELECT string_agg(pg_get_constraintdef(c.oid), ' ;; ') FROM pg_constraint c
           WHERE c.conrelid = to_regclass('public.pos_import_rows') AND c.contype = 'c'
             AND pg_get_constraintdef(c.oid) ILIKE '%octet_length%')
  UNION ALL
  SELECT 'old_committed_sha_index_gone',
         NOT EXISTS (SELECT 1 FROM pg_indexes
                      WHERE schemaname = 'public' AND indexname = 'pos_import_batches_committed_sha_uidx'),
         NULL
  UNION ALL
  SELECT 'fp_batch_index_is_partial',
         EXISTS (SELECT 1 FROM pg_indexes
                  WHERE schemaname = 'public' AND tablename = 'pos_import_committed_files'
                    AND indexname = 'pos_import_committed_files_batch_idx'
                    AND indexdef ILIKE '%(batch_id)%' AND indexdef ILIKE '%batch_id IS NOT NULL%'),
         (SELECT indexdef FROM pg_indexes
           WHERE schemaname = 'public' AND indexname = 'pos_import_committed_files_batch_idx')
  UNION ALL
  SELECT 'indexes_7_exist',
         (SELECT count(*) FROM pg_indexes
           WHERE schemaname = 'public'
             AND (tablename, indexname) IN (
               ('pos_import_batches', 'pos_import_batches_business_time_idx'),
               ('pos_import_batches', 'pos_import_batches_expires_idx'),
               ('pos_import_rows', 'pos_import_rows_batch_status_idx'),
               ('pos_import_row_errors', 'pos_import_errors_batch_row_idx'),
               ('pos_import_row_errors', 'pos_import_errors_batch_sev_idx'),
               ('pos_import_row_errors', 'pos_import_errors_business_time_idx'),
               ('pos_import_committed_files', 'pos_import_committed_files_batch_idx'))) = 7,
         NULL
  UNION ALL
  SELECT 'fk_total_13', (SELECT count(*) FROM fk_actual) = 13, (SELECT count(*)::text FROM fk_actual)
  UNION ALL
  SELECT 'business_fks_cascade_4',
         (SELECT count(*) FROM fk_actual a
           WHERE a.reftbl = 'businesses' AND a.cols = ARRAY['business_id'] AND a.deltype = 'c') = 4,
         NULL
  UNION ALL
  SELECT 'created_by_and_committed_by_fks_set_null',
         EXISTS (SELECT 1 FROM fk_actual a
                  WHERE a.tbl = 'pos_import_batches' AND a.cols = ARRAY['created_by']
                    AND a.reftbl = 'users' AND a.deltype = 'n')
         AND EXISTS (SELECT 1 FROM fk_actual a
                      WHERE a.tbl = 'pos_import_committed_files' AND a.cols = ARRAY['committed_by']
                        AND a.reftbl = 'users' AND a.deltype = 'n'),
         NULL

  -- E. composite FKs: columns, referenced columns, delete action, SET NULL column
  UNION ALL
  SELECT 'fk: ' || e.conname,
         EXISTS (SELECT 1 FROM fk_actual a
                  WHERE a.conname = e.conname AND a.tbl = e.tbl AND a.reftbl = e.reftbl
                    AND a.cols = e.cols AND a.refcols = e.refcols AND a.deltype = e.deltype
                    AND a.setcols IS NOT DISTINCT FROM e.setcols),
         (SELECT 'cols=' || a.cols::text || ' ref=' || a.reftbl || a.refcols::text
                 || ' del=' || a.deltype || ' setcols=' || COALESCE(a.setcols::text, '-')
            FROM fk_actual a WHERE a.conname = e.conname)
    FROM fk_expected e

  -- F. triggers: enabled, BEFORE UPDATE row-level (tgtype 19), right table, right function
  UNION ALL
  SELECT 'trigger_batches_updated_at',
         (SELECT count(*) FROM pg_trigger tg
            JOIN pg_class c ON c.oid = tg.tgrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND NOT tg.tgisinternal AND c.relname = 'pos_import_batches'
             AND tg.tgname = 'trg_pos_import_batches_updated_at' AND tg.tgtype = 19
             AND tg.tgenabled = 'O'
             AND tg.tgfoid = to_regprocedure('public.pos_touch_updated_at()')::oid) = 1,
         NULL
  UNION ALL
  SELECT 'trigger_rows_updated_at',
         (SELECT count(*) FROM pg_trigger tg
            JOIN pg_class c ON c.oid = tg.tgrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND NOT tg.tgisinternal AND c.relname = 'pos_import_rows'
             AND tg.tgname = 'trg_pos_import_rows_updated_at' AND tg.tgtype = 19
             AND tg.tgenabled = 'O'
             AND tg.tgfoid = to_regprocedure('public.pos_touch_updated_at()')::oid) = 1,
         NULL
  UNION ALL
  SELECT 'no_other_triggers_incl_fp_table',
         (SELECT count(*) FROM pg_trigger tg
            JOIN pg_class c ON c.oid = tg.tgrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND NOT tg.tgisinternal AND c.relname IN (SELECT t FROM tbl_all)) = 2,
         NULL

  -- G. functions: exact signatures, owner, definer, volatility, grants
  UNION ALL
  SELECT 'fn: ' || regexp_replace(sig, '\(.*$', ''),
         CASE WHEN fn_oid IS NULL THEN false ELSE (
              prokind = 'f' AND prosecdef = e_definer AND owner = 'postgres' AND vol_actual = e_vol
          AND has_function_privilege('anon', fn_oid, 'EXECUTE') = e_anon
          AND has_function_privilege('authenticated', fn_oid, 'EXECUTE') = e_auth
          AND has_function_privilege('service_role', fn_oid, 'EXECUTE') = e_svc
          AND EXISTS (SELECT 1 FROM pg_proc q,
                             aclexplode(COALESCE(q.proacl, acldefault('f', q.proowner))) a
                       WHERE q.oid = fn_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') = e_public
         ) END,
         sig || ' owner=' || COALESCE(owner, '?') || ' definer=' || COALESCE(prosecdef::text, '?')
    FROM fn
  UNION ALL
  SELECT 'seven_import_functions_only',
         (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname LIKE 'pos\_import\_%' ESCAPE '\') = 7
         AND (SELECT count(*) FROM fn WHERE fn_oid IS NOT NULL) = 7,
         NULL
  UNION ALL
  SELECT 'fn_search_path_pinned_7',
         (SELECT count(*) FROM fn
           WHERE proconfig IS NOT NULL AND array_length(proconfig, 1) = 1
             AND regexp_replace(proconfig[1], '[\s"'']', '', 'g') = 'search_path=pg_catalog,public,pg_temp') = 7,
         (SELECT string_agg(DISTINCT array_to_string(proconfig, ';'), ' || ') FROM fn)
  UNION ALL
  SELECT 'body_require_user_uses_import_key',
         COALESCE((SELECT f.prosrc ILIKE '%pos.import.manage%' AND f.prosrc ILIKE '%inventory_can_manage%'
                          AND f.prosrc NOT ILIKE '%pos_can_manage%'
                     FROM fn f WHERE f.sig = 'public.pos_import_require_user(uuid,uuid)'), false),
         NULL
  UNION ALL
  SELECT 'body_can_access_uses_import_key',
         COALESCE((SELECT f.prosrc ILIKE '%pos.import.manage%' AND f.prosrc ILIKE '%inventory_can_manage%'
                          AND f.prosrc ILIKE '%inventory_locations%'
                     FROM fn f WHERE f.sig = 'public.pos_import_can_access(uuid,uuid)'), false),
         NULL
  UNION ALL
  SELECT 'no_body_uses_pos_can_manage',
         NOT EXISTS (SELECT 1 FROM fn WHERE prosrc ILIKE '%pos_can_manage%'),
         NULL
  UNION ALL
  SELECT 'body_cleanup_has_no_filename',
         COALESCE((SELECT f.prosrc NOT ILIKE '%filename%'
                     FROM fn f WHERE f.sig = 'public.pos_import_cleanup_expired_batch(uuid)'), false),
         NULL
  UNION ALL
  SELECT 'body_set_status_null_guard',
         COALESCE((SELECT f.prosrc ILIKE '%p_status IS NULL OR%'
                     FROM fn f WHERE f.sig = 'public.pos_import_set_status(uuid,text,jsonb)'), false),
         NULL
  UNION ALL
  SELECT 'body_stage_rows_limits',
         COALESCE((SELECT f.prosrc ILIKE '%pos_import_too_many_errors%' AND f.prosrc ILIKE '%pos_import_row_too_large%'
                          AND f.prosrc ILIKE '%25000%' AND f.prosrc NOT ILIKE '%pg_column_size%'
                     FROM fn f WHERE f.sig = 'public.pos_import_stage_rows(uuid,jsonb,jsonb)'), false),
         NULL
  UNION ALL
  SELECT 'body_location_current_branch_3_rpcs',
         (SELECT count(*) FROM fn f
           WHERE f.sig IN ('public.pos_import_stage_rows(uuid,jsonb,jsonb)',
                           'public.pos_import_set_status(uuid,text,jsonb)',
                           'public.pos_import_cancel_batch(uuid)')
             AND f.prosrc ILIKE '%inventory_locations%'
             AND f.prosrc ILIKE '%pos_import_require_user(v_b.business_id, v_branch)%'
             AND f.prosrc NOT ILIKE '%pos_import_require_user(v_b.business_id, v_b.branch_id)%') = 3,
         NULL
  UNION ALL
  SELECT 'body_create_batch_uses_fingerprint_table',
         COALESCE((SELECT f.prosrc ILIKE '%pos_import_committed_files%' AND f.prosrc ILIKE '%allow_reimport%'
                          AND f.prosrc ILIKE '%v_fp_found%'
                          AND f.prosrc NOT ILIKE '%status = ''committed''%'
                     FROM fn f WHERE f.sig = 'public.pos_import_create_batch(uuid,uuid,uuid,text,text,integer,jsonb)'), false),
         NULL
  UNION ALL
  SELECT 'body_cleanup_leaves_fingerprint_table',
         COALESCE((SELECT f.prosrc NOT ILIKE '%pos_import_committed_files%'
                     FROM fn f WHERE f.sig = 'public.pos_import_cleanup_expired_batch(uuid)'), false),
         NULL
  UNION ALL
  SELECT 'inventory_core_has_no_client_or_public_grants',
         NOT has_function_privilege('anon', 'public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)'::regprocedure, 'EXECUTE')
         AND NOT has_function_privilege('authenticated', 'public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)'::regprocedure, 'EXECUTE')
         AND NOT has_function_privilege('service_role', 'public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)'::regprocedure, 'EXECUTE')
         AND NOT EXISTS (
           SELECT 1 FROM pg_proc p,
                  aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
            WHERE p.oid = 'public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)'::regprocedure
              AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
         NULL

  -- H. storage bucket
  UNION ALL
  SELECT 'bucket_pos_import_private_2mb_csv_only',
         EXISTS (SELECT 1 FROM storage.buckets
                  WHERE id = 'pos-import' AND name = 'pos-import' AND public = false
                    AND file_size_limit = 2097152
                    AND allowed_mime_types = ARRAY['text/csv']::text[]),
         NULL
  UNION ALL
  SELECT 'no_storage_objects_policy_for_bucket',
         NOT EXISTS (SELECT 1 FROM pg_policies
                      WHERE schemaname = 'storage' AND tablename = 'objects'
                        AND (qual ILIKE '%pos-import%' OR with_check ILIKE '%pos-import%')),
         NULL

  -- I. permission key pos.import.manage
  UNION ALL
  SELECT 'key_one_active_row_domain_pos',
         (SELECT count(*) FROM public.staff_permissions WHERE key = 'pos.import.manage') = 1
         AND EXISTS (SELECT 1 FROM public.staff_permissions
                      WHERE key = 'pos.import.manage' AND is_active AND domain = 'pos'
                        AND description = 'Import products by CSV'),
         NULL
  UNION ALL
  SELECT 'key_granted_exactly_owner_admin_manager',
         (SELECT array_agg(r.platform_role::text ORDER BY r.platform_role::text)
            FROM public.staff_role_permissions srp
            JOIN public.staff_permissions sp ON sp.id = srp.permission_id AND sp.key = 'pos.import.manage'
            JOIN public.staff_roles r ON r.id = srp.role_id
           WHERE r.role_scope = 'platform' AND r.is_active) = ARRAY['admin','manager','owner']
         AND (SELECT count(*) FROM public.staff_role_permissions srp
                JOIN public.staff_permissions sp ON sp.id = srp.permission_id AND sp.key = 'pos.import.manage') = 3,
         (SELECT array_agg(r.platform_role::text ORDER BY r.platform_role::text)::text
            FROM public.staff_role_permissions srp
            JOIN public.staff_permissions sp ON sp.id = srp.permission_id AND sp.key = 'pos.import.manage'
            JOIN public.staff_roles r ON r.id = srp.role_id)
  UNION ALL
  SELECT 'key_not_in_entity_role_defaults',
         NOT EXISTS (SELECT 1 FROM public.entity_role_permission_defaults
                      WHERE 'pos.import.manage' = ANY (permission_keys)),
         NULL
  UNION ALL
  SELECT 'pos_keys_total_16',
         (SELECT count(*) FROM public.staff_permissions WHERE key LIKE 'pos.%') = 16,
         (SELECT count(*)::text FROM public.staff_permissions WHERE key LIKE 'pos.%')
)
SELECT check_name, ok, detail
  FROM (SELECT check_name, COALESCE(ok, false) AS ok, detail FROM res) q
 ORDER BY ok, check_name;