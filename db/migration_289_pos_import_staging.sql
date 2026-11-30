-- migration_289_pos_import_staging.sql
-- DRAFT ONLY. DO NOT APPLY TO ANY DATABASE WITHOUT OWNER APPROVAL.
--
-- POS Phase 1 import (part 1 of 2): staging tables, batch RPCs, retention cleanup RPC,
-- private storage bucket. The commit RPC (pos_import_commit_chunk) is migration 290.
-- Design gate: docs/handoff/pos-phase1-import-appendix.md (merged, PR #27).
--
-- Depends on: 268 (inventory), 281, 287 (pos.* keys), 288 (pos_settings, pos_audit_write,
-- pos_can_manage, pos_touch_updated_at).
--
-- Differences from the appendix DDL (all deliberate):
--   * UNIQUE (id, business_id) on pos_import_batches so child composite FKs are valid.
--   * Composite FKs use ON DELETE SET NULL (single column), never nulling business_id.
--   * expires_at is NOT NULL, default now() + 30 days.
--   * currency is read from pos_settings server-side, never taken from the caller.
--   * storage_path is built by the RPC: pos-import/{business_id}/{batch_id}.csv
--   * Branch scope comes from the location; a mismatched p_branch_id is refused (pos_forbidden).
--   * User RPCs refuse auth.uid() IS NULL (they do NOT copy 288's service_role bypass).
--     Only pos_import_cleanup_expired_batch accepts service_role.
--
-- Revision 29 Nov 2026 (approved appendix): adds the pos.import.manage permission key
-- (built-in owner/admin/manager roles). Every user RPC requires BOTH
-- staff_has_permission(pos.import.manage) AND inventory_can_manage against the CURRENT branch
-- of the batch's location (no branch or no location = business-wide access needed). A view
-- helper pos_import_can_access serves the SELECT policies. stage_rows enforces a 25,000 error
-- limit and a 128 KB row-size check; set_status refuses NULL status; audit detail changes.
-- Seven functions: require_user, can_access, create_batch, stage_rows, set_status,
-- cancel_batch, cleanup_expired_batch.
--
-- Revision 2, 29 Nov 2026 (owner decision): permanent duplicate-file protection. New table
-- pos_import_committed_files keeps a hash-only record of every committed import file; it
-- outlives the batch (retention cleanup never touches it). create_batch refuses a file that has
-- a record unless options.allow_reimport is true (audited). The partial unique index on
-- committed batches is removed. Four tables, seven functions. Written by migration 290.
--
-- One transaction.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0) Preflight
-- ---------------------------------------------------------------------------
DO $pre$
DECLARE
  v_missing text;
  v_role text;
  v_n integer;
BEGIN
  SELECT string_agg(x, ', ') INTO v_missing
    FROM unnest(ARRAY[
      'public.businesses', 'public.business_branches', 'public.inventory_items',
      'public.inventory_locations', 'public.pos_settings', 'public.pos_sellable_inventory_links',
      'public.pos_audit_logs', 'public.staff_permissions', 'public.staff_roles',
      'public.staff_role_permissions', 'public.entity_role_permission_defaults', 'storage.buckets'
    ]) AS x WHERE to_regclass(x) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_289_PRECONDITION: missing relation(s): %', v_missing;
  END IF;

  SELECT string_agg(x, ', ') INTO v_missing
    FROM unnest(ARRAY[
      'public.pos_audit_write(uuid,text,text,uuid,jsonb)',
      'public.pos_can_manage(uuid,uuid)',
      'public.pos_can_view(uuid,uuid)',
      'public.pos_touch_updated_at()',
      'public.inventory_can_manage(uuid,uuid)',
      'public.staff_has_permission(uuid,text,uuid)',
      'public.inventory_apply_movement(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)',
      'public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)'
    ]) AS x WHERE to_regprocedure(x) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_289_PRECONDITION: missing function(s): %', v_missing;
  END IF;

  IF (SELECT count(*) FROM public.staff_permissions WHERE key LIKE 'pos.%') < 15 THEN
    RAISE EXCEPTION 'MIGRATION_289_PRECONDITION: 287 pos.* keys missing';
  END IF;

  IF EXISTS (SELECT 1 FROM public.staff_permissions WHERE key = 'pos.import.manage') THEN
    RAISE EXCEPTION 'MIGRATION_289_PRECONDITION: permission key pos.import.manage already exists';
  END IF;
  IF EXISTS (SELECT 1 FROM public.entity_role_permission_defaults
              WHERE 'pos.import.manage' = ANY (permission_keys)) THEN
    RAISE EXCEPTION 'MIGRATION_289_PRECONDITION: pos.import.manage already in entity_role_permission_defaults';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['owner', 'admin', 'manager'] LOOP
    SELECT count(*) INTO v_n FROM public.staff_roles
     WHERE role_scope = 'platform' AND is_active AND platform_role = v_role;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'MIGRATION_289_PRECONDITION: platform role % expected exactly once, found %', v_role, v_n;
    END IF;
  END LOOP;

  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'pos_settings'
         AND column_name IN ('business_id', 'currency')) <> 2 THEN
    RAISE EXCEPTION 'MIGRATION_289_PRECONDITION: pos_settings.business_id/currency missing';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname LIKE 'pos\_import\_%' ESCAPE '\')
     OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname LIKE 'pos\_import\_%' ESCAPE '\') THEN
    RAISE EXCEPTION 'MIGRATION_289_PRECONDITION: pos_import_* objects already exist';
  END IF;

  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'pos-import') THEN
    RAISE EXCEPTION 'MIGRATION_289_PRECONDITION: storage bucket pos-import already exists';
  END IF;
END
$pre$;

-- ---------------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------------
CREATE TABLE public.pos_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id uuid,
  location_id uuid,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  source_filename text NOT NULL CHECK (char_length(source_filename) BETWEEN 1 AND 255),
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  file_size_bytes integer NOT NULL CHECK (file_size_bytes BETWEEN 1 AND 2097152),
  row_count integer NOT NULL DEFAULT 0 CHECK (row_count BETWEEN 0 AND 5000),
  status text NOT NULL DEFAULT 'uploaded'
    CHECK (status IN ('uploaded','parsed','validated','previewed','committing','committed','failed','cancelled')),
  source_type text NOT NULL DEFAULT 'csv' CHECK (source_type = 'csv'),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  options jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(options) = 'object'),
  summary jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(summary) = 'object'),
  error_report_path text CHECK (error_report_path IS NULL OR char_length(error_report_path) <= 300),
  storage_path text CHECK (storage_path IS NULL OR char_length(storage_path) <= 300),
  committed_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_import_batches_id_business_key UNIQUE (id, business_id),
  CONSTRAINT pos_import_batches_committed_at_check
    CHECK (status <> 'committed' OR committed_at IS NOT NULL),
  CONSTRAINT pos_import_batches_branch_fk FOREIGN KEY (branch_id, business_id)
    REFERENCES public.business_branches(id, business_id) ON DELETE SET NULL (branch_id),
  CONSTRAINT pos_import_batches_location_fk FOREIGN KEY (location_id, business_id)
    REFERENCES public.inventory_locations(id, business_id) ON DELETE SET NULL (location_id)
);

-- No unique index on committed batches: the duplicate-file block is pos_import_committed_files.
CREATE INDEX pos_import_batches_business_time_idx
  ON public.pos_import_batches (business_id, created_at DESC);
CREATE INDEX pos_import_batches_expires_idx
  ON public.pos_import_batches (expires_at);

CREATE TABLE public.pos_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  row_number integer NOT NULL CHECK (row_number > 0),
  raw jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(raw) = 'object' AND octet_length(raw::text) <= 131072),
  normalized jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(normalized) = 'object' AND octet_length(normalized::text) <= 131072),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','valid','warning','error','draft_incomplete','committed','skipped')),
  match_kind text
    CHECK (match_kind IS NULL OR match_kind IN ('sku','barcode','none','ambiguous','barcode_sku_conflict')),
  matched_inventory_item_id uuid,
  matched_sellable_id uuid,
  result jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(result) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_import_rows_batch_row_unique UNIQUE (batch_id, row_number),
  CONSTRAINT pos_import_rows_id_business_key UNIQUE (id, business_id),
  CONSTRAINT pos_import_rows_batch_business_fk FOREIGN KEY (batch_id, business_id)
    REFERENCES public.pos_import_batches(id, business_id) ON DELETE CASCADE,
  CONSTRAINT pos_import_rows_item_fk FOREIGN KEY (matched_inventory_item_id, business_id)
    REFERENCES public.inventory_items(id, business_id) ON DELETE SET NULL (matched_inventory_item_id)
);

CREATE INDEX pos_import_rows_batch_status_idx ON public.pos_import_rows (batch_id, status);

CREATE TABLE public.pos_import_row_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  row_id uuid,
  row_number integer NOT NULL CHECK (row_number > 0),
  severity text NOT NULL CHECK (severity IN ('warning','error')),
  field text CHECK (field IS NULL OR char_length(field) <= 100),
  code text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 80),
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_import_errors_batch_business_fk FOREIGN KEY (batch_id, business_id)
    REFERENCES public.pos_import_batches(id, business_id) ON DELETE CASCADE,
  CONSTRAINT pos_import_errors_row_fk FOREIGN KEY (row_id, business_id)
    REFERENCES public.pos_import_rows(id, business_id) ON DELETE CASCADE
);

CREATE INDEX pos_import_errors_batch_row_idx ON public.pos_import_row_errors (batch_id, row_number);
CREATE INDEX pos_import_errors_batch_sev_idx ON public.pos_import_row_errors (batch_id, severity);
CREATE INDEX pos_import_errors_business_time_idx ON public.pos_import_row_errors (business_id, created_at DESC);

-- Permanent record of every committed import file: hash only, no file, rows or filename.
-- It outlives the batch: retention cleanup deletes batches, never these rows. batch_id is
-- cleared when its batch is deleted. Written only by migration 290's commit function, in the
-- same transaction that marks the batch committed.
CREATE TABLE public.pos_import_committed_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  batch_id uuid,
  committed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  first_committed_at timestamptz NOT NULL DEFAULT now(),
  last_committed_at timestamptz NOT NULL DEFAULT now(),
  commit_count integer NOT NULL DEFAULT 1 CHECK (commit_count >= 1),
  CONSTRAINT pos_import_committed_files_business_sha_key UNIQUE (business_id, file_sha256),
  CONSTRAINT pos_import_committed_files_time_check CHECK (last_committed_at >= first_committed_at),
  CONSTRAINT pos_import_committed_files_batch_fk FOREIGN KEY (batch_id, business_id)
    REFERENCES public.pos_import_batches(id, business_id) ON DELETE SET NULL (batch_id)
);

CREATE INDEX pos_import_committed_files_batch_idx
  ON public.pos_import_committed_files (batch_id) WHERE batch_id IS NOT NULL;

CREATE TRIGGER trg_pos_import_batches_updated_at
  BEFORE UPDATE ON public.pos_import_batches
  FOR EACH ROW EXECUTE FUNCTION public.pos_touch_updated_at();
CREATE TRIGGER trg_pos_import_rows_updated_at
  BEFORE UPDATE ON public.pos_import_rows
  FOR EACH ROW EXECUTE FUNCTION public.pos_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 2) RLS and privileges: SELECT only; every write goes through a definer RPC
-- ---------------------------------------------------------------------------
ALTER TABLE public.pos_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_import_row_errors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_import_committed_files ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.pos_import_batches, public.pos_import_rows, public.pos_import_row_errors
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.pos_import_batches, public.pos_import_rows, public.pos_import_row_errors
  TO authenticated, service_role;

-- The fingerprint table is closed to every client role: no policies, no grants. Only
-- definer functions read or write it.
REVOKE ALL ON public.pos_import_committed_files FROM PUBLIC, anon, authenticated, service_role;

-- View-access helper for the SELECT policies. Authorizes against the CURRENT branch of the
-- batch's location; a missing location or a location with no branch needs business-wide access.
CREATE OR REPLACE FUNCTION public.pos_import_can_access(p_business_id uuid, p_location_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
  SELECT auth.uid() IS NOT NULL
     AND p_business_id IS NOT NULL
     AND public.staff_has_permission(p_business_id, 'pos.import.manage', br.branch_id)
     AND public.inventory_can_manage(p_business_id, br.branch_id)
    FROM (SELECT (SELECT l.branch_id FROM public.inventory_locations l
                   WHERE l.id = p_location_id AND l.business_id = p_business_id) AS branch_id) br;
$fn$;

CREATE POLICY pos_import_batches_select ON public.pos_import_batches
  FOR SELECT TO authenticated USING (public.pos_import_can_access(business_id, location_id));
CREATE POLICY pos_import_rows_select ON public.pos_import_rows
  FOR SELECT TO authenticated
  USING ((batch_id, business_id) IN (SELECT b.id, b.business_id FROM public.pos_import_batches b));
CREATE POLICY pos_import_errors_select ON public.pos_import_row_errors
  FOR SELECT TO authenticated
  USING ((batch_id, business_id) IN (SELECT b.id, b.business_id FROM public.pos_import_batches b));

-- ---------------------------------------------------------------------------
-- 3) Internal caller check (not callable by any client role)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pos_import_require_user(p_business_id uuid, p_branch_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  IF auth.uid() IS NULL OR p_business_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id)
     OR NOT (public.staff_has_permission(p_business_id, 'pos.import.manage', p_branch_id)
             AND public.inventory_can_manage(p_business_id, p_branch_id)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
END
$fn$;

-- ---------------------------------------------------------------------------
-- 4) Batch RPCs (SECURITY DEFINER; caller must be an authenticated user)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pos_import_create_batch(
  p_business_id uuid,
  p_branch_id uuid,
  p_location_id uuid,
  p_source_filename text,
  p_file_sha256 text,
  p_file_size_bytes integer,
  p_options jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_loc_branch uuid;
  v_branch uuid;
  v_currency text;
  v_fp_batch uuid;
  v_fp_loc uuid;
  v_fp_at timestamptz;
  v_fp_found boolean := false;
  v_reimport boolean := false;
  v_id uuid := gen_random_uuid();
  v_path text;
BEGIN
  IF auth.uid() IS NULL OR p_business_id IS NULL OR p_location_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  SELECT l.branch_id INTO v_loc_branch
    FROM public.inventory_locations l
   WHERE l.id = p_location_id AND l.business_id = p_business_id AND l.status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  -- Authorize against the LOCATION's branch only. A caller-supplied branch must match it.
  IF p_branch_id IS NOT NULL AND p_branch_id IS DISTINCT FROM v_loc_branch THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  v_branch := v_loc_branch;

  PERFORM public.pos_import_require_user(p_business_id, v_branch);

  IF p_source_filename IS NULL OR char_length(p_source_filename) NOT BETWEEN 1 AND 255
     OR p_file_sha256 IS NULL OR p_file_sha256 !~ '^[0-9a-f]{64}$'
     OR p_file_size_bytes IS NULL OR p_file_size_bytes NOT BETWEEN 1 AND 2097152
     OR (p_options IS NOT NULL AND (jsonb_typeof(p_options) <> 'object' OR pg_column_size(p_options) > 20000))
     OR (p_options IS NOT NULL AND jsonb_typeof(p_options) = 'object' AND p_options ? 'allow_reimport'
         AND jsonb_typeof(p_options -> 'allow_reimport') <> 'boolean') THEN
    RAISE EXCEPTION 'Invalid import batch input' USING ERRCODE = '23514', HINT = 'pos_import_bad_input';
  END IF;

  SELECT s.currency INTO v_currency FROM public.pos_settings s WHERE s.business_id = p_business_id;
  IF v_currency IS NULL THEN
    RAISE EXCEPTION 'POS settings (currency) required before import'
      USING ERRCODE = '23514', HINT = 'pos_settings_missing';
  END IF;

  v_reimport := COALESCE((p_options -> 'allow_reimport') = 'true'::jsonb, false);

  -- Duplicate-file block: the permanent fingerprint record (it outlives the batch).
  -- Business-wide. The batch id is shown only while that batch still exists and the caller may view it.
  SELECT f.batch_id, f.last_committed_at INTO v_fp_batch, v_fp_at
    FROM public.pos_import_committed_files f
   WHERE f.business_id = p_business_id AND f.file_sha256 = p_file_sha256;
  v_fp_found := FOUND;
  IF v_fp_found AND NOT v_reimport THEN
    IF v_fp_batch IS NOT NULL THEN
      SELECT b.location_id INTO v_fp_loc FROM public.pos_import_batches b WHERE b.id = v_fp_batch;
    END IF;
    RETURN jsonb_build_object('batch_id', NULL, 'existing_committed', true,
                              'existing_committed_at', v_fp_at,
                              'existing_committed_batch_id',
                              CASE WHEN v_fp_batch IS NOT NULL
                                    AND public.pos_import_can_access(p_business_id, v_fp_loc)
                                   THEN v_fp_batch ELSE NULL END);
  END IF;

  v_path := 'pos-import/' || p_business_id::text || '/' || v_id::text || '.csv';

  INSERT INTO public.pos_import_batches (
    id, business_id, branch_id, location_id, created_by, source_filename, file_sha256,
    file_size_bytes, currency, options, storage_path
  ) VALUES (
    v_id, p_business_id, v_branch, p_location_id, auth.uid(), p_source_filename, p_file_sha256,
    p_file_size_bytes, v_currency, COALESCE(p_options, '{}'::jsonb), v_path
  );

  PERFORM public.pos_audit_write(
    p_business_id, 'pos_import_batch_created', 'pos_import_batches', v_id,
    jsonb_build_object('batch_id', v_id, 'filename', p_source_filename, 'file_sha256', p_file_sha256,
                       'file_size_bytes', p_file_size_bytes, 'branch_id', v_branch,
                       'location_id', p_location_id,
                       'reimport_of_committed_file', (v_fp_found AND v_reimport),
                       'previous_commit_at', CASE WHEN v_fp_found THEN v_fp_at ELSE NULL END)
  );

  RETURN jsonb_build_object('batch_id', v_id, 'storage_path', v_path, 'status', 'uploaded',
                            'existing_committed', false, 'existing_committed_at', NULL,
                            'existing_committed_batch_id', NULL, 'reimport', (v_fp_found AND v_reimport));
END
$fn$;

CREATE OR REPLACE FUNCTION public.pos_import_stage_rows(
  p_batch_id uuid,
  p_rows jsonb,
  p_errors jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_b public.pos_import_batches%ROWTYPE;
  v_rows integer := 0;
  v_errs integer := 0;
  v_total integer;
  v_branch uuid;
  v_active boolean;
  v_big integer;
  v_err_existing integer;
BEGIN
  IF auth.uid() IS NULL OR p_batch_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  SELECT * INTO v_b FROM public.pos_import_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  -- Authorize against the location's CURRENT branch; a gone location (NULL) needs business-wide access.
  SELECT l.branch_id, (l.status = 'active') INTO v_branch, v_active
    FROM public.inventory_locations l
   WHERE l.id = v_b.location_id AND l.business_id = v_b.business_id
     FOR SHARE;
  PERFORM public.pos_import_require_user(v_b.business_id, v_branch);
  IF v_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Import location is not active'
      USING ERRCODE = '23514', HINT = 'pos_import_location_inactive';
  END IF;

  IF v_b.status NOT IN ('uploaded', 'parsed') THEN
    RAISE EXCEPTION 'Batch is not accepting rows' USING ERRCODE = '23514', HINT = 'pos_import_bad_status';
  END IF;
  IF jsonb_typeof(COALESCE(p_rows, '[]'::jsonb)) <> 'array'
     OR jsonb_typeof(COALESCE(p_errors, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(COALESCE(p_rows, '[]'::jsonb)) > 500
     OR jsonb_array_length(COALESCE(p_errors, '[]'::jsonb)) > 2000 THEN
    RAISE EXCEPTION 'Invalid row payload (arrays, max 500 rows and 2000 errors per call)'
      USING ERRCODE = '23514', HINT = 'pos_import_bad_input';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(COALESCE(p_rows, '[]'::jsonb)) AS r(status text)
              WHERE r.status IN ('committed', 'skipped')) THEN
    RAISE EXCEPTION 'Rows cannot be staged as committed or skipped'
      USING ERRCODE = '23514', HINT = 'pos_import_bad_input';
  END IF;

  SELECT r.row_number INTO v_big
    FROM jsonb_to_recordset(COALESCE(p_rows, '[]'::jsonb)) AS r(row_number integer, raw jsonb, normalized jsonb)
   WHERE octet_length(COALESCE(r.raw, '{}'::jsonb)::text) > 131072
      OR octet_length(COALESCE(r.normalized, '{}'::jsonb)::text) > 131072
   ORDER BY r.row_number LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Row % is too large (max 131072 bytes)', v_big
      USING ERRCODE = '23514', HINT = 'pos_import_row_too_large';
  END IF;

  SELECT count(*) INTO v_err_existing FROM public.pos_import_row_errors WHERE batch_id = p_batch_id;
  IF v_err_existing + jsonb_array_length(COALESCE(p_errors, '[]'::jsonb)) > 25000 THEN
    RAISE EXCEPTION 'Too many errors (max 25000 per batch)'
      USING ERRCODE = '23514', HINT = 'pos_import_too_many_errors';
  END IF;

  INSERT INTO public.pos_import_rows (batch_id, business_id, row_number, raw, normalized, status, match_kind)
  SELECT p_batch_id, v_b.business_id, r.row_number, COALESCE(r.raw, '{}'::jsonb),
         COALESCE(r.normalized, '{}'::jsonb), COALESCE(r.status, 'pending'), r.match_kind
    FROM jsonb_to_recordset(COALESCE(p_rows, '[]'::jsonb))
         AS r(row_number integer, raw jsonb, normalized jsonb, status text, match_kind text);
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  INSERT INTO public.pos_import_row_errors (batch_id, business_id, row_id, row_number, severity, field, code, message)
  SELECT p_batch_id, v_b.business_id, rw.id, e.row_number, e.severity, e.field, e.code, left(e.message, 500)
    FROM jsonb_to_recordset(COALESCE(p_errors, '[]'::jsonb))
         AS e(row_number integer, severity text, field text, code text, message text)
    LEFT JOIN public.pos_import_rows rw ON rw.batch_id = p_batch_id AND rw.row_number = e.row_number;
  GET DIAGNOSTICS v_errs = ROW_COUNT;

  SELECT count(*) INTO v_total FROM public.pos_import_rows WHERE batch_id = p_batch_id;
  IF v_total > 5000 THEN
    RAISE EXCEPTION 'Too many rows (max 5000)' USING ERRCODE = '23514', HINT = 'pos_import_too_many_rows';
  END IF;

  UPDATE public.pos_import_batches SET status = 'parsed', row_count = v_total WHERE id = p_batch_id;

  RETURN jsonb_build_object('batch_id', p_batch_id, 'rows_added', v_rows, 'errors_added', v_errs,
                            'row_count', v_total);
END
$fn$;

CREATE OR REPLACE FUNCTION public.pos_import_set_status(
  p_batch_id uuid,
  p_status text,
  p_summary jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_b public.pos_import_batches%ROWTYPE;
  v_counts jsonb;
  v_branch uuid;
  v_active boolean;
BEGIN
  IF auth.uid() IS NULL OR p_batch_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  SELECT * INTO v_b FROM public.pos_import_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  -- Authorize against the location's CURRENT branch; a gone location (NULL) needs business-wide access.
  SELECT l.branch_id, (l.status = 'active') INTO v_branch, v_active
    FROM public.inventory_locations l
   WHERE l.id = v_b.location_id AND l.business_id = v_b.business_id
     FOR SHARE;
  PERFORM public.pos_import_require_user(v_b.business_id, v_branch);
  IF v_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Import location is not active'
      USING ERRCODE = '23514', HINT = 'pos_import_location_inactive';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('validated', 'previewed')
     OR (p_status = 'validated' AND v_b.status NOT IN ('parsed', 'validated', 'previewed'))
     OR (p_status = 'previewed' AND v_b.status NOT IN ('validated', 'previewed'))
     OR (p_summary IS NOT NULL AND (jsonb_typeof(p_summary) <> 'object' OR pg_column_size(p_summary) > 20000)) THEN
    RAISE EXCEPTION 'Invalid status change' USING ERRCODE = '23514', HINT = 'pos_import_bad_status';
  END IF;

  UPDATE public.pos_import_batches
     SET status = p_status, summary = COALESCE(p_summary, summary)
   WHERE id = p_batch_id;

  IF p_status = 'validated' THEN
    SELECT COALESCE(jsonb_object_agg(s.status, s.n), '{}'::jsonb) INTO v_counts
      FROM (SELECT status, count(*) AS n FROM public.pos_import_rows WHERE batch_id = p_batch_id GROUP BY status) s;
    PERFORM public.pos_audit_write(
      v_b.business_id, 'pos_import_validation_completed', 'pos_import_batches', p_batch_id,
      jsonb_build_object('batch_id', p_batch_id, 'row_count', v_b.row_count, 'status_counts', v_counts,
                         'branch_id', v_b.branch_id, 'location_id', v_b.location_id,
                         'filename', v_b.source_filename, 'summary', COALESCE(p_summary, v_b.summary),
                         'file_sha256', v_b.file_sha256)
    );
  END IF;
END
$fn$;

CREATE OR REPLACE FUNCTION public.pos_import_cancel_batch(p_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_b public.pos_import_batches%ROWTYPE;
  v_branch uuid;
BEGIN
  IF auth.uid() IS NULL OR p_batch_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  SELECT * INTO v_b FROM public.pos_import_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  -- Authorize against the location's CURRENT branch; a gone location (NULL) needs business-wide access.
  SELECT l.branch_id INTO v_branch
    FROM public.inventory_locations l
   WHERE l.id = v_b.location_id AND l.business_id = v_b.business_id
     FOR SHARE;
  PERFORM public.pos_import_require_user(v_b.business_id, v_branch);

  IF v_b.status = 'cancelled' THEN
    RETURN jsonb_build_object('batch_id', p_batch_id, 'status', 'cancelled', 'already_cancelled', true);
  END IF;
  IF v_b.status NOT IN ('uploaded', 'parsed', 'validated', 'previewed', 'failed') THEN
    RAISE EXCEPTION 'Batch cannot be cancelled in this status'
      USING ERRCODE = '23514', HINT = 'pos_import_bad_status';
  END IF;

  UPDATE public.pos_import_batches SET status = 'cancelled' WHERE id = p_batch_id;

  PERFORM public.pos_audit_write(
    v_b.business_id, 'pos_import_batch_cancelled', 'pos_import_batches', p_batch_id,
    jsonb_build_object('batch_id', p_batch_id, 'previous_status', v_b.status,
                       'row_count', v_b.row_count, 'file_sha256', v_b.file_sha256,
                       'branch_id', v_b.branch_id, 'location_id', v_b.location_id,
                       'filename', v_b.source_filename, 'summary', v_b.summary)
  );
  RETURN jsonb_build_object('batch_id', p_batch_id, 'status', 'cancelled', 'already_cancelled', false);
END
$fn$;

-- System-only retention cleanup. Called by the cron route AFTER the stored object is deleted.
CREATE OR REPLACE FUNCTION public.pos_import_cleanup_expired_batch(p_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_b public.pos_import_batches%ROWTYPE;
  v_errors integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' OR p_batch_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  SELECT * INTO v_b FROM public.pos_import_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('deleted', false, 'reason', 'not_found');
  END IF;
  IF v_b.status = 'committing' THEN
    RETURN jsonb_build_object('deleted', false, 'reason', 'committing');
  END IF;
  IF v_b.expires_at > now() THEN
    RETURN jsonb_build_object('deleted', false, 'reason', 'not_expired');
  END IF;

  SELECT count(*) INTO v_errors FROM public.pos_import_row_errors WHERE batch_id = p_batch_id;

  PERFORM public.pos_audit_write(
    v_b.business_id, 'pos_import_retention_cleanup', 'pos_import_batches', p_batch_id,
    jsonb_build_object('batch_id', p_batch_id,
                       'file_sha256', v_b.file_sha256, 'status', v_b.status,
                       'row_count', v_b.row_count, 'error_count', v_errors,
                       'deleted_at', now())
  );

  DELETE FROM public.pos_import_batches WHERE id = p_batch_id;
  RETURN jsonb_build_object('deleted', true, 'reason', 'expired');
END
$fn$;

-- ---------------------------------------------------------------------------
-- 5) Ownership and function grants
-- ---------------------------------------------------------------------------
ALTER FUNCTION public.pos_import_require_user(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public.pos_import_can_access(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public.pos_import_create_batch(uuid, uuid, uuid, text, text, integer, jsonb) OWNER TO postgres;
ALTER FUNCTION public.pos_import_stage_rows(uuid, jsonb, jsonb) OWNER TO postgres;
ALTER FUNCTION public.pos_import_set_status(uuid, text, jsonb) OWNER TO postgres;
ALTER FUNCTION public.pos_import_cancel_batch(uuid) OWNER TO postgres;
ALTER FUNCTION public.pos_import_cleanup_expired_batch(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.pos_import_can_access(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_import_require_user(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_import_create_batch(uuid, uuid, uuid, text, text, integer, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_import_stage_rows(uuid, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_import_set_status(uuid, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_import_cancel_batch(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_import_cleanup_expired_batch(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- User RPCs: authenticated, plus service_role so the in-function auth.uid() guard is what refuses.
GRANT EXECUTE ON FUNCTION public.pos_import_create_batch(uuid, uuid, uuid, text, text, integer, jsonb)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_import_stage_rows(uuid, jsonb, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_import_set_status(uuid, text, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_import_cancel_batch(uuid) TO authenticated, service_role;
-- View helper for the SELECT policies: authenticated only (policies run as the caller).
GRANT EXECUTE ON FUNCTION public.pos_import_can_access(uuid, uuid) TO authenticated;
-- Cleanup: service_role only.
GRANT EXECUTE ON FUNCTION public.pos_import_cleanup_expired_batch(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 6) Private storage bucket for the non-production driver (no storage.objects policies:
--    no browser access; server code uses the service role)
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('pos-import', 'pos-import', false, 2097152, ARRAY['text/csv']);

-- ---------------------------------------------------------------------------
-- 7) Permission key pos.import.manage: built-in owner/admin/manager roles, viewer none (287 pattern).
--    domain is generated from the key prefix. Preflight already refused if the key existed.
-- ---------------------------------------------------------------------------
DO $perm$
DECLARE
  v_key_id uuid;
  v_n integer;
BEGIN
  INSERT INTO public.staff_permissions (key, description)
  VALUES ('pos.import.manage', 'Import products by CSV')
  RETURNING id INTO v_key_id;

  INSERT INTO public.staff_role_permissions (role_id, permission_id)
  SELECT r.id, v_key_id
    FROM public.staff_roles r
   WHERE r.role_scope = 'platform' AND r.is_active
     AND r.platform_role IN ('owner', 'admin', 'manager');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'MIGRATION_289_POSTCONDITION: expected 3 role grants for pos.import.manage, inserted %', v_n;
  END IF;

  IF (SELECT count(*) FROM public.staff_role_permissions WHERE permission_id = v_key_id) <> 3
     OR NOT EXISTS (SELECT 1 FROM public.staff_permissions
                     WHERE id = v_key_id AND is_active AND domain = 'pos') THEN
    RAISE EXCEPTION 'MIGRATION_289_POSTCONDITION: pos.import.manage must be active (domain pos) and held by exactly 3 roles';
  END IF;
END
$perm$;

COMMIT;

NOTIFY pgrst, 'reload schema';