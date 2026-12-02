-- migration_295_pos_import_commit_guard_verification.sql
-- Read-only verification for migration 295.
-- Writes nothing. Every row must show ok = true (false rows sort first).

WITH
fn AS (
  SELECT p.oid AS fn_oid, p.prokind, p.prosecdef, p.provolatile::text AS vol_actual,
         pg_get_userbyid(p.proowner) AS owner, p.proconfig, p.prosrc
    FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.pos_import_commit_chunk(uuid,integer)')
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
  SELECT 'fn_commit_chunk_295_pending_guard_present',
         COALESCE((SELECT prosrc ILIKE '%pos_import_pending_rows%' AND prosrc ILIKE '%Rows are still pending%' FROM fn WHERE fn_oid IS NOT NULL), false),
         NULL
  UNION ALL
  SELECT 'fn_commit_chunk_295_pending_guard_before_committing_write',
         COALESCE((SELECT position('pos_import_pending_rows' in prosrc) > 0
                          AND position('pos_import_pending_rows' in prosrc) < position('SET status = ''committing''' in prosrc)
                    FROM fn WHERE fn_oid IS NOT NULL), false),
         'pending guard must appear before batch status is set to committing'
  UNION ALL
  SELECT 'fn_commit_chunk_295_incomplete_guard_present',
         COALESCE((SELECT prosrc ILIKE '%pos_import_incomplete_rows%' AND prosrc ILIKE '%eligible_unprocessed%' FROM fn WHERE fn_oid IS NOT NULL), false),
         NULL
  UNION ALL
  SELECT 'fn_commit_chunk_295_incomplete_guard_before_fingerprint_write',
         COALESCE((SELECT position('pos_import_incomplete_rows' in prosrc) > 0
                          AND position('pos_import_incomplete_rows' in prosrc) < position('INSERT INTO public.pos_import_committed_files' in prosrc)
                    FROM fn WHERE fn_oid IS NOT NULL), false),
         'incomplete guard must appear before committed_files fingerprint insert'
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
)
SELECT check_name, ok, detail
  FROM (SELECT check_name, COALESCE(ok, false) AS ok, detail FROM res) q
 ORDER BY ok, check_name;
