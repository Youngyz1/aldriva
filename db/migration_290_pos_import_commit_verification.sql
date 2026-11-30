-- migration_290_pos_import_commit_verification.sql
-- Read-only verification for migration 290.
-- Writes nothing. Every row must show ok = true (false rows sort first).

WITH
fn_expected(sig, e_definer, e_anon, e_auth, e_svc, e_public, e_vol) AS (
  VALUES
    ('public.pos_import_commit_chunk(uuid,integer)', true, false, true, true, false, 'v')
),
fn AS (
  SELECT e.*, p.oid AS fn_oid, p.prokind, p.prosecdef, p.provolatile::text AS vol_actual,
         pg_get_userbyid(p.proowner) AS owner, p.proconfig, p.prosrc
    FROM fn_expected e
    LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.sig)
),
res AS (
  SELECT 'fn_exists_commit_chunk'::text AS check_name,
         to_regprocedure('public.pos_import_commit_chunk(uuid,integer)') IS NOT NULL AS ok,
         NULL::text AS detail
  UNION ALL
  SELECT 'fn_commit_chunk_owner_definer_search_path',
         (SELECT count(*) FROM fn
           WHERE fn_oid IS NOT NULL AND owner='postgres' AND prosecdef AND vol_actual='v'
             AND proconfig IS NOT NULL AND array_length(proconfig,1)=1
             AND regexp_replace(proconfig[1], '[\s"'']', '', 'g') = 'search_path=pg_catalog,public,pg_temp') = 1,
         (SELECT 'owner='||COALESCE(owner,'?')||' definer='||COALESCE(prosecdef::text,'?')||' vol='||COALESCE(vol_actual,'?')||' cfg='||COALESCE(array_to_string(proconfig,';'),'?') FROM fn LIMIT 1)
  UNION ALL
  SELECT 'fn_commit_chunk_grants',
         (SELECT fn_oid IS NOT NULL
                 AND has_function_privilege('anon', fn_oid, 'EXECUTE')=false
                 AND has_function_privilege('authenticated', fn_oid, 'EXECUTE')=true
                 AND has_function_privilege('service_role', fn_oid, 'EXECUTE')=true
                 AND NOT EXISTS (
                   SELECT 1 FROM pg_proc q, aclexplode(COALESCE(q.proacl, acldefault('f',q.proowner))) a
                   WHERE q.oid=fn.fn_oid AND a.grantee=0 AND a.privilege_type='EXECUTE')
          FROM fn LIMIT 1),
         NULL
  UNION ALL
  SELECT 'fn_commit_chunk_refuses_null_uid',
         COALESCE((SELECT (prosrc ILIKE '%auth.uid() IS NULL%' OR prosrc ILIKE '%v_uid IS NULL%') AND prosrc ILIKE '%pos_forbidden%' FROM fn WHERE fn_oid IS NOT NULL), false),
         NULL
  UNION ALL
  SELECT 'fn_commit_chunk_uses_wrapper_not_core',
         COALESCE((SELECT prosrc ILIKE '%inventory_apply_movement(%' AND prosrc NOT ILIKE '%inventory_apply_movement_core(%' FROM fn WHERE fn_oid IS NOT NULL), false),
         NULL
  UNION ALL
  SELECT 'fn_commit_chunk_no_288_service_role_bypass',
         COALESCE((SELECT prosrc NOT ILIKE '%COALESCE(auth.role(), '''') <> ''service_role''%'
                          AND prosrc NOT ILIKE '%service_role%pos_upsert_sellable_link%' FROM fn WHERE fn_oid IS NOT NULL), false),
         NULL
  UNION ALL
  SELECT 'fn_commit_chunk_checks_pos_import_manage_and_inventory',
         COALESCE((SELECT prosrc ILIKE '%pos.import.manage%' AND prosrc ILIKE '%inventory_can_manage%' FROM fn WHERE fn_oid IS NOT NULL), false),
         NULL
  UNION ALL
  SELECT 'fn_commit_chunk_writes_committed_files',
         COALESCE((SELECT prosrc ILIKE '%pos_import_committed_files%' AND prosrc ILIKE '%allow_reimport%' FROM fn WHERE fn_oid IS NOT NULL), false),
         NULL
  UNION ALL
  SELECT 'fn_commit_chunk_audit_events',
         COALESCE((SELECT prosrc ILIKE '%pos_import_chunk_started%' AND prosrc ILIKE '%pos_import_chunk_completed%'
                          AND prosrc ILIKE '%pos_import_batch_committed%' AND prosrc ILIKE '%pos_audit_write%' FROM fn WHERE fn_oid IS NOT NULL), false),
         NULL
  UNION ALL
  SELECT 'fn_commit_chunk_stale_lease_15min',
         COALESCE((SELECT prosrc ILIKE '%15 minutes%' AND prosrc ILIKE '%committing%' FROM fn WHERE fn_oid IS NOT NULL), false),
         NULL
  UNION ALL
  SELECT 'wrapper_9arg_signature_and_grants',
         to_regprocedure('public.inventory_apply_movement(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)') IS NOT NULL
         AND has_function_privilege('authenticated','public.inventory_apply_movement(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)','EXECUTE')
         AND has_function_privilege('service_role','public.inventory_apply_movement(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)','EXECUTE')
         AND NOT has_function_privilege('anon','public.inventory_apply_movement(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)','EXECUTE'),
         NULL
  UNION ALL
  SELECT 'core_no_client_grants',
         NOT has_function_privilege('anon','public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)','EXECUTE')
         AND NOT has_function_privilege('authenticated','public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)','EXECUTE')
         AND NOT has_function_privilege('service_role','public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)','EXECUTE'),
         NULL
  UNION ALL
  SELECT 'pos_import_manage_key_active',
         EXISTS (SELECT 1 FROM public.staff_permissions WHERE key='pos.import.manage' AND is_active),
         NULL
  UNION ALL
  SELECT 'target_tables_rls_enabled',
         (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
           WHERE n.nspname='public' AND c.relname IN ('products','menu_items','services','menu_sections','service_categories') AND c.relrowsecurity) = 5,
         NULL
  UNION ALL
  SELECT 'menu_item_organizer_trigger_exists',
         EXISTS (
           SELECT 1 FROM pg_trigger tg
           JOIN pg_class c ON c.oid=tg.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
           JOIN pg_proc p ON p.oid=tg.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
           WHERE n.nspname='public' AND c.relname='menu_items' AND tg.tgname='trg_menu_items_organizer_match' AND NOT tg.tgisinternal
             AND pn.nspname='public' AND p.proname='check_menu_item_organizer_match'),
         'trigger public.menu_items.trg_menu_items_organizer_match (fn public.check_menu_item_organizer_match())'
  UNION ALL
  SELECT 'product_status_transition_trigger_exists',
         EXISTS (
           SELECT 1 FROM pg_trigger tg
           JOIN pg_class c ON c.oid=tg.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
           JOIN pg_proc p ON p.oid=tg.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
           WHERE n.nspname='public' AND c.relname='products' AND tg.tgname='trg_enforce_product_status_transition' AND NOT tg.tgisinternal
             AND pn.nspname='public' AND p.proname='enforce_product_status_transition'),
         'trigger public.products.trg_enforce_product_status_transition (fn public.enforce_product_status_transition())'
  UNION ALL
  SELECT 'pos_sellable_link_guard_trigger_exists',
         EXISTS (SELECT 1 FROM pg_trigger tg JOIN pg_class c ON c.oid=tg.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
                 WHERE n.nspname='public' AND c.relname='pos_sellable_inventory_links' AND tg.tgname='trg_pos_sellable_links_guard' AND NOT tg.tgisinternal),
         NULL
  UNION ALL
  SELECT 'required_columns_missing',
         (WITH required(table_name, column_name) AS (
            VALUES
              ('pos_import_batches','id'),('pos_import_batches','business_id'),('pos_import_batches','branch_id'),('pos_import_batches','location_id'),
              ('pos_import_batches','created_by'),('pos_import_batches','file_sha256'),('pos_import_batches','row_count'),('pos_import_batches','status'),
              ('pos_import_batches','currency'),('pos_import_batches','options'),('pos_import_batches','summary'),('pos_import_batches','committed_at'),
              ('pos_import_batches','expires_at'),('pos_import_batches','updated_at'),
              ('pos_import_rows','id'),('pos_import_rows','batch_id'),('pos_import_rows','business_id'),('pos_import_rows','row_number'),
              ('pos_import_rows','raw'),('pos_import_rows','normalized'),('pos_import_rows','status'),('pos_import_rows','match_kind'),
              ('pos_import_rows','matched_inventory_item_id'),('pos_import_rows','matched_sellable_id'),('pos_import_rows','result'),('pos_import_rows','updated_at'),
              ('pos_import_row_errors','id'),('pos_import_row_errors','batch_id'),('pos_import_row_errors','business_id'),('pos_import_row_errors','row_id'),
              ('pos_import_row_errors','row_number'),('pos_import_row_errors','severity'),('pos_import_row_errors','field'),('pos_import_row_errors','code'),
              ('pos_import_row_errors','message'),
              ('pos_import_committed_files','id'),('pos_import_committed_files','business_id'),('pos_import_committed_files','file_sha256'),
              ('pos_import_committed_files','batch_id'),('pos_import_committed_files','committed_by'),('pos_import_committed_files','first_committed_at'),
              ('pos_import_committed_files','last_committed_at'),('pos_import_committed_files','commit_count'),
              ('products','id'),('products','owner_id'),('products','business_id'),('products','name'),('products','slug'),
              ('products','description'),('products','images'),('products','price_type'),('products','stock_quantity'),
              ('products','status'),('products','updated_at'),
              ('menu_items','id'),('menu_items','section_id'),('menu_items','organizer_id'),('menu_items','name'),
              ('menu_items','description'),('menu_items','price'),('menu_items','position'),('menu_items','is_active'),('menu_items','updated_at'),
              ('menu_sections','id'),('menu_sections','organizer_id'),('menu_sections','name'),('menu_sections','is_active'),
              ('services','id'),('services','organizer_id'),('services','title'),('services','slug'),('services','description'),
              ('services','price'),('services','is_active'),('services','category_id'),('services','booking_mode'),('services','position'),('services','updated_at'),
              ('service_categories','id'),('service_categories','organizer_id'),('service_categories','title'),('service_categories','slug'),('service_categories','is_active'),
              ('inventory_items','id'),('inventory_items','business_id'),('inventory_items','name'),('inventory_items','sku'),
              ('inventory_items','barcode'),('inventory_items','category'),('inventory_items','description'),('inventory_items','item_type'),
              ('inventory_items','unit'),('inventory_items','cost_price'),('inventory_items','selling_price'),('inventory_items','min_stock'),
              ('inventory_items','reorder_quantity'),('inventory_items','is_active'),('inventory_items','created_by'),('inventory_items','updated_at'),
              ('inventory_balances','item_id'),('inventory_balances','location_id'),('inventory_balances','business_id'),
              ('inventory_movements','business_id'),('inventory_movements','item_id'),('inventory_movements','location_id'),
              ('inventory_locations','id'),('inventory_locations','business_id'),('inventory_locations','branch_id'),('inventory_locations','status'),
              ('profiles','id'),('profiles','role'),('profiles','status'),
              ('businesses','id')
          )
          SELECT count(*) = 0
            FROM required r
            LEFT JOIN information_schema.columns c
              ON c.table_schema='public' AND c.table_name=r.table_name AND c.column_name=r.column_name
           WHERE c.column_name IS NULL),
         (WITH required(table_name, column_name) AS (
            VALUES
              ('pos_import_batches','id'),('pos_import_batches','business_id'),('pos_import_batches','branch_id'),('pos_import_batches','location_id'),
              ('pos_import_batches','created_by'),('pos_import_batches','file_sha256'),('pos_import_batches','row_count'),('pos_import_batches','status'),
              ('pos_import_batches','currency'),('pos_import_batches','options'),('pos_import_batches','summary'),('pos_import_batches','committed_at'),
              ('pos_import_batches','expires_at'),('pos_import_batches','updated_at'),
              ('pos_import_rows','id'),('pos_import_rows','batch_id'),('pos_import_rows','business_id'),('pos_import_rows','row_number'),
              ('pos_import_rows','raw'),('pos_import_rows','normalized'),('pos_import_rows','status'),('pos_import_rows','match_kind'),
              ('pos_import_rows','matched_inventory_item_id'),('pos_import_rows','matched_sellable_id'),('pos_import_rows','result'),('pos_import_rows','updated_at'),
              ('pos_import_row_errors','id'),('pos_import_row_errors','batch_id'),('pos_import_row_errors','business_id'),('pos_import_row_errors','row_id'),
              ('pos_import_row_errors','row_number'),('pos_import_row_errors','severity'),('pos_import_row_errors','field'),('pos_import_row_errors','code'),
              ('pos_import_row_errors','message'),
              ('pos_import_committed_files','id'),('pos_import_committed_files','business_id'),('pos_import_committed_files','file_sha256'),
              ('pos_import_committed_files','batch_id'),('pos_import_committed_files','committed_by'),('pos_import_committed_files','first_committed_at'),
              ('pos_import_committed_files','last_committed_at'),('pos_import_committed_files','commit_count'),
              ('products','id'),('products','owner_id'),('products','business_id'),('products','name'),('products','slug'),
              ('products','description'),('products','images'),('products','price_type'),('products','stock_quantity'),
              ('products','status'),('products','updated_at'),
              ('menu_items','id'),('menu_items','section_id'),('menu_items','organizer_id'),('menu_items','name'),
              ('menu_items','description'),('menu_items','price'),('menu_items','position'),('menu_items','is_active'),('menu_items','updated_at'),
              ('menu_sections','id'),('menu_sections','organizer_id'),('menu_sections','name'),('menu_sections','is_active'),
              ('services','id'),('services','organizer_id'),('services','title'),('services','slug'),('services','description'),
              ('services','price'),('services','is_active'),('services','category_id'),('services','booking_mode'),('services','position'),('services','updated_at'),
              ('service_categories','id'),('service_categories','organizer_id'),('service_categories','title'),('service_categories','slug'),('service_categories','is_active'),
              ('inventory_items','id'),('inventory_items','business_id'),('inventory_items','name'),('inventory_items','sku'),
              ('inventory_items','barcode'),('inventory_items','category'),('inventory_items','description'),('inventory_items','item_type'),
              ('inventory_items','unit'),('inventory_items','cost_price'),('inventory_items','selling_price'),('inventory_items','min_stock'),
              ('inventory_items','reorder_quantity'),('inventory_items','is_active'),('inventory_items','created_by'),('inventory_items','updated_at'),
              ('inventory_balances','item_id'),('inventory_balances','location_id'),('inventory_balances','business_id'),
              ('inventory_movements','business_id'),('inventory_movements','item_id'),('inventory_movements','location_id'),
              ('inventory_locations','id'),('inventory_locations','business_id'),('inventory_locations','branch_id'),('inventory_locations','status'),
              ('profiles','id'),('profiles','role'),('profiles','status'),
              ('businesses','id')
          )
          SELECT COALESCE(string_agg(format('%I.%I', r.table_name, r.column_name), ', ' ORDER BY r.table_name, r.column_name), 'none')
            FROM required r
            LEFT JOIN information_schema.columns c
              ON c.table_schema='public' AND c.table_name=r.table_name AND c.column_name=r.column_name
           WHERE c.column_name IS NULL)
  UNION ALL
  SELECT 'profiles_role_status_for_platform_admin_249_231',
         (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles'
           AND column_name IN ('id','role','status')) >= 3,
         '249/231 pattern: profiles.role=admin AND profiles.status=active'
  UNION ALL
  SELECT 'fn_commit_chunk_row_kind_contract',
         (SELECT p.prosrc LIKE '%v_norm->>''row_kind''%' AND p.prosrc LIKE '%pos_import_bad_kind%'
            AND replace(p.prosrc, 'row_kind', '') NOT LIKE '%v_norm->>''kind''%'
            AND p.prosrc NOT LIKE '%v_norm->>''type''%'
            AND p.prosrc NOT LIKE '%v_norm->>''title''%'
            AND p.prosrc NOT LIKE '%v_norm->>''menu_section''%'
            AND p.prosrc NOT LIKE '%v_norm->>''category_name''%'
            AND replace(p.prosrc, 'cost_price', '') NOT LIKE '%v_norm->>''cost''%'
            AND replace(p.prosrc, 'selling_price', '') NOT LIKE '%v_norm->>''price''%'
            AND p.prosrc NOT LIKE '%v_norm->>''quantity''%'
            AND p.prosrc NOT LIKE '%v_norm->>''is_active''%'
            AND p.prosrc NOT LIKE '%v_norm->>''image_url''%'
          FROM pg_proc p WHERE p.oid = to_regprocedure('public.pos_import_commit_chunk(uuid,integer)')),
         'row_kind only; removed aliases/image_url/is_active not read'
)
SELECT check_name, ok, detail
  FROM (SELECT check_name, COALESCE(ok, false) AS ok, detail FROM res) q
 ORDER BY ok, check_name;
