-- migration_289_pos_import_staging_rollback.sql
-- DRAFT ONLY. DO NOT APPLY WITHOUT OWNER APPROVAL.
-- Fail-closed rollback for migration 289, revision 2 (permanent fingerprint table, 29 Nov 2026).
--
-- Refuses (changes nothing) if: a table or function of 289 is missing; any other pos_import_*
-- relation or function exists (roll back 290 first); any import batch, row, error or committed-file
-- record exists (the committed-file rows are the permanent duplicate-file record and are never
-- deleted silently); any object is stored in the pos-import bucket; the key pos.import.manage is
-- held by anything other than exactly the three built-in platform roles (owner, admin, manager;
-- disabled roles count), is in entity_role_permission_defaults, or is referenced by any other table.
-- Then, in one transaction: drops the four tables (their policies, triggers and indexes go with
-- them), drops the 7 functions, deletes exactly 3 role grants and exactly 1 key.
-- The four import tables are locked ACCESS EXCLUSIVE before the empty checks. No CASCADE.
-- pos_audit_logs rows are append-only and are never touched.
--
-- The pos-import storage bucket is NOT deleted here: Supabase protect triggers reject a direct
-- delete, which would undo this whole transaction (do not use the storage.allow_delete_query
-- bypass). Delete the empty bucket in the Supabase Dashboard (Storage) afterwards. Re-applying
-- forward 289 needs that done first: its preflight refuses while the bucket exists.

BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $pre$
DECLARE
  v_bad      text;
  v_t        text;
  v_expected oid[];
  v_key_id   uuid;
  v_n        integer;
  v_ok       integer;
  v_d        integer;
  v_fk       record;
BEGIN
  -- 1. All four tables must exist.
  FOREACH v_t IN ARRAY ARRAY['pos_import_batches', 'pos_import_rows', 'pos_import_row_errors', 'pos_import_committed_files'] LOOP
    IF to_regclass('public.' || v_t) IS NULL THEN
      RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: table % is missing. State is not what 289 created.', v_t;
    END IF;
  END LOOP;

  -- 2. Lock them before any empty check.
  LOCK TABLE public.pos_import_batches, public.pos_import_rows, public.pos_import_row_errors,
             public.pos_import_committed_files
    IN ACCESS EXCLUSIVE MODE;

  -- 3. No unexpected pos_import_* relation.
  SELECT c.relname INTO v_bad
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname LIKE 'pos\_import\_%' ESCAPE '\'
     AND c.relkind IN ('r', 'v', 'm', 'S', 'f', 'p')
     AND c.relname NOT IN ('pos_import_batches', 'pos_import_rows', 'pos_import_row_errors', 'pos_import_committed_files')
   ORDER BY c.relname LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: unexpected pos_import_* relation (%). Roll back dependent migrations first.', v_bad;
  END IF;

  -- 4. Exact function identities: all seven must exist, and nothing else named pos_import_*.
  v_expected := ARRAY[
    to_regprocedure('public.pos_import_require_user(uuid,uuid)')::oid,
    to_regprocedure('public.pos_import_can_access(uuid,uuid)')::oid,
    to_regprocedure('public.pos_import_create_batch(uuid,uuid,uuid,text,text,integer,jsonb)')::oid,
    to_regprocedure('public.pos_import_stage_rows(uuid,jsonb,jsonb)')::oid,
    to_regprocedure('public.pos_import_set_status(uuid,text,jsonb)')::oid,
    to_regprocedure('public.pos_import_cancel_batch(uuid)')::oid,
    to_regprocedure('public.pos_import_cleanup_expired_batch(uuid)')::oid
  ];
  IF EXISTS (SELECT 1 FROM unnest(v_expected) e WHERE e IS NULL) THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: one of the seven expected function signatures is missing.';
  END IF;
  SELECT p.oid::regprocedure::text INTO v_bad
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname LIKE 'pos\_import\_%' ESCAPE '\'
     AND p.oid <> ALL (v_expected)
   ORDER BY 1 LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: unexpected pos_import_* function or overload (%). Roll back dependent migrations (290) first.', v_bad;
  END IF;

  -- 5. Empty checks (tables are locked).
  IF EXISTS (SELECT 1 FROM public.pos_import_batches) THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: pos_import_batches has rows. Cancel and clean them up first.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pos_import_rows) THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: pos_import_rows has rows.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pos_import_row_errors) THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: pos_import_row_errors has rows.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pos_import_committed_files) THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: pos_import_committed_files has rows. They are the permanent duplicate-file record; delete them by hand, on purpose, before rolling back.';
  END IF;

  -- 6. The bucket must hold no objects (the bucket row itself is left for a manual Dashboard delete).
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'pos-import') THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: storage bucket pos-import still holds objects. Delete them first.';
  END IF;

  -- 7. Permission key: present once, defaults untouched, held by exactly the three built-in platform roles.
  SELECT id INTO v_key_id FROM public.staff_permissions WHERE key = 'pos.import.manage';
  IF v_key_id IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: permission key pos.import.manage is missing. State is not what 289 created.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.entity_role_permission_defaults
              WHERE 'pos.import.manage' = ANY (permission_keys)) THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: pos.import.manage is in entity_role_permission_defaults.';
  END IF;

  SELECT count(*) INTO v_n FROM public.staff_role_permissions WHERE permission_id = v_key_id;
  SELECT count(*), count(DISTINCT r.platform_role) INTO v_ok, v_d
    FROM public.staff_role_permissions srp
    JOIN public.staff_roles r ON r.id = srp.role_id
   WHERE srp.permission_id = v_key_id
     AND r.role_scope = 'platform'
     AND r.platform_role IN ('owner', 'admin', 'manager');
  IF v_n <> 3 OR v_ok <> 3 OR v_d <> 3 THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: pos.import.manage must be held by exactly the three built-in roles (owner, admin, manager); found % grants, % on built-in roles, % distinct.', v_n, v_ok, v_d;
  END IF;

  -- 8. No other table may reference the key (a per-person grant route, for example).
  FOR v_fk IN
    SELECT c.conrelid::regclass::text AS tbl, a.attname::text AS col, array_length(c.conkey, 1) AS ncols
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.contype = 'f'
       AND c.confrelid = 'public.staff_permissions'::regclass
       AND c.conrelid <> 'public.staff_role_permissions'::regclass
  LOOP
    IF v_fk.ncols <> 1 THEN
      RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: unexpected multi-column reference to staff_permissions from %.', v_fk.tbl;
    END IF;
    EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', v_fk.tbl, v_fk.col) INTO v_n USING v_key_id;
    IF v_n > 0 THEN
      RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: % row(s) in % still reference pos.import.manage.', v_n, v_fk.tbl;
    END IF;
  END LOOP;
END
$pre$;

-- Tables first (the SELECT policies depend on pos_import_can_access). The fingerprint table
-- references the batches table, so it goes first.
DROP TABLE public.pos_import_committed_files;
DROP TABLE public.pos_import_row_errors;
DROP TABLE public.pos_import_rows;
DROP TABLE public.pos_import_batches;

DROP FUNCTION public.pos_import_cleanup_expired_batch(uuid);
DROP FUNCTION public.pos_import_cancel_batch(uuid);
DROP FUNCTION public.pos_import_set_status(uuid, text, jsonb);
DROP FUNCTION public.pos_import_stage_rows(uuid, jsonb, jsonb);
DROP FUNCTION public.pos_import_create_batch(uuid, uuid, uuid, text, text, integer, jsonb);
DROP FUNCTION public.pos_import_can_access(uuid, uuid);
DROP FUNCTION public.pos_import_require_user(uuid, uuid);

DO $key$
DECLARE
  v_key_id uuid;
  v_n      integer;
BEGIN
  SELECT id INTO v_key_id FROM public.staff_permissions WHERE key = 'pos.import.manage';

  DELETE FROM public.staff_role_permissions WHERE permission_id = v_key_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: expected to remove exactly 3 role grants, removed %.', v_n;
  END IF;

  DELETE FROM public.staff_permissions WHERE id = v_key_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: expected to remove exactly 1 permission key, removed %.', v_n;
  END IF;
END
$key$;

-- Post-condition: everything 289 created (except the bucket row) is gone.
DO $post$
BEGIN
  IF to_regclass('public.pos_import_batches') IS NOT NULL
     OR to_regclass('public.pos_import_rows') IS NOT NULL
     OR to_regclass('public.pos_import_row_errors') IS NOT NULL
     OR to_regclass('public.pos_import_committed_files') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname LIKE 'pos\_import\_%' ESCAPE '\')
     OR EXISTS (SELECT 1 FROM public.staff_permissions WHERE key = 'pos.import.manage') THEN
    RAISE EXCEPTION 'MIGRATION_289_ROLLBACK_BLOCKED: post-condition failed, a 289 object is still present.';
  END IF;
END
$post$;

COMMIT;

NOTIFY pgrst, 'reload schema';

SELECT 'MIGRATION_289_ROLLBACK_COMMITTED' AS result,
       (SELECT count(*) FROM storage.buckets WHERE id = 'pos-import') AS bucket_rows_still_present;