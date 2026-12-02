-- migration_295_pos_import_commit_guard.sql
-- POS Phase 1 import guard hardening for pos_import_commit_chunk (full CREATE OR REPLACE, copied from 290).
-- Depends on: 268, 281, 287, 288, 289, 290. Design gate: docs/handoff/pos-phase1-import-appendix.md.
--
-- 295 changes (and only these):
--   1) After permission/status/fingerprint checks and before any row processing or committing-status write,
--      if any row in the batch has status 'pending', raise 23514 / hint pos_import_pending_rows.
--   2) At completion, if any valid/warning/draft_incomplete row lacks commit_processed, raise 23514 /
--      hint pos_import_incomplete_rows and do not mark batch committed or write committed_files fingerprint.
--      Additive summary/count field: eligible_unprocessed.
-- No other behavior, signature, grant, or existing return key changes.
--
-- Phase 1 CSV mapper must emit exactly these keys in pos_import_rows.normalized:
--   row_kind (required: product | menu_item | service | inventory_item;
--             missing, blank, or unknown = row error 23514, hint pos_import_bad_kind;
--             there is NO default kind),
--   name, sku, barcode, description, category, unit, item_type,
--   cost_price, selling_price, min_stock, reorder_quantity, opening_stock,
--   section, service_category, booking_mode, price_type, publish.
-- Missing key and blank value mean the same thing (no value).
-- 290 MUST NOT read any other normalized key/alias.
--
-- Retry contract: clients must retry on SQLSTATE 40001 (serialization_failure)
-- or 40P01 (deadlock_detected); 290 re-raises those states.
--
-- Rules enforced here (not in app code):
--   * auth.uid() required before any write; no 288-style service_role bypass.
--   * Caller needs pos.import.manage AND inventory_can_manage at the batch location's CURRENT branch.
--   * Chunks of max 200 rows, resumable by batch id; committed/skipped/error rows are not re-applied.
--   * A committed batch returns its stored summary.
--   * Stale lease: committing with no progress for 15 minutes -> failed, then resumable.
--   * Same transaction as batch commit writes pos_import_committed_files (insert or allow_reimport upsert).
--   * One-branch importer limits enforced in DB (see appendix E.5 / prompt decisions).
--   * Opening stock only via PUBLIC 9-arg inventory_apply_movement wrapper, type/reference_type 'opening'.
--   * Balance lock taken before movement-history check; lock held until saved.
--   * No raw CSV/row payloads in audit logs.
--
-- One transaction. Idempotent where safe.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0) Preflight: fail closed before any write if relied-on shape differs.
-- ---------------------------------------------------------------------------
-- 295 precondition: this migration REPLACES pos_import_commit_chunk (290 body).
-- Idempotent by choice: CREATE OR REPLACE + idempotent grants/postcondition make
-- re-running safe. If 295 markers are already present we proceed and let the
-- postcondition confirm the final state; we do NOT fail on already-applied.
DO $pre$
DECLARE
  v_missing text;
  v_fn oid;
  v_def text;
  v_prosecdef boolean;
  v_proconfig text;
BEGIN
  -- Required 289/290 tables must exist.
  SELECT string_agg(x, ', ') INTO v_missing
    FROM unnest(ARRAY[
      'public.pos_import_batches',
      'public.pos_import_rows',
      'public.pos_import_committed_files'
    ]) x WHERE to_regclass(x) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_295_PRECONDITION: missing required relation(s): %', v_missing;
  END IF;

  -- Target function must exist (295 replaces 290; 290 must have been applied).
  v_fn := to_regprocedure('public.pos_import_commit_chunk(uuid,integer)');
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_295_PRECONDITION: public.pos_import_commit_chunk(uuid,integer) is missing; apply migration 290 first';
  END IF;

  SELECT p.prosecdef,
         COALESCE(array_to_string(p.proconfig, ';'), ''),
         pg_get_functiondef(p.oid)
    INTO v_prosecdef, v_proconfig, v_def
    FROM pg_proc p
   WHERE p.oid = v_fn;

  -- Capture pre-replace security shape for postcondition (same transaction).
  PERFORM set_config('migration_295.pre_prosecdef', v_prosecdef::text, true);
  PERFORM set_config('migration_295.pre_proconfig', v_proconfig, true);

  -- Idempotency note: if 295 markers already present, allow re-run (CREATE OR REPLACE is safe).
  IF v_def ILIKE '%pos_import_pending_rows%' OR v_def ILIKE '%pos_import_incomplete_rows%' THEN
    RAISE NOTICE 'MIGRATION_295_PRECONDITION: 295 markers already present; proceeding idempotently';
  END IF;
END
$pre$;

-- ---------------------------------------------------------------------------
-- 1) Commit chunk RPC
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pos_import_commit_chunk(
  p_batch_id uuid,
  p_limit integer DEFAULT 200
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_batch public.pos_import_batches%ROWTYPE;
  v_branch uuid;
  v_loc_active boolean;
  v_is_whole_business boolean;
  v_org uuid;
  v_org_role_ok boolean;
  v_platform_admin boolean;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 200);
  v_row public.pos_import_rows%ROWTYPE;
  v_processed integer := 0;
  v_claimed integer := 0;
  v_now timestamptz := now();
  v_summary jsonb;
  v_counts jsonb;
  v_allow_reimport boolean := false;
  -- per row
  v_norm jsonb;
  v_raw jsonb;
  v_kind text;
  v_name text;
  v_sku_raw text;
  v_sku text;
  v_barcode text;
  v_desc text;
  v_category text;
  v_unit text;
  v_item_type text;
  v_cost numeric;
  v_sell numeric;
  v_min_stock numeric;
  v_reorder numeric;
  v_publish boolean;
  v_qty numeric;
  v_section_name text;
  v_section_id uuid;
  v_service_category_name text;
  v_service_category_id uuid;
  v_booking_mode text;
  v_price_type text;
  -- match/create
  v_match_item_id uuid;
  v_match_kind text;
  v_item_id uuid;
  v_existing_item public.inventory_items%ROWTYPE;
  v_sellable_id uuid;
  v_link_id uuid;
  v_existing_link public.pos_sellable_inventory_links%ROWTYPE;
  v_sellable_status text := 'committed';
  v_draft_fields text[] := ARRAY[]::text[];
  v_warnings text[] := ARRAY[]::text[];
  v_errors text[] := ARRAY[]::text[];
  v_stock_applied boolean := false;
  v_stock_skipped boolean := false;
  v_stock_msg text := NULL;
  v_result jsonb;
  v_force_one_branch_limits boolean := false;
  v_slug text;
  v_slug_base text;
  v_try_slug text;
  v_n integer;
  v_i integer;
  v_has_movements boolean;
  v_balance_lock uuid;
  v_currency text;
  v_currency_exp integer;
  v_price_text text;
  v_cost_text text;
  v_price_decimals integer;
  v_sellable_desc text;
  v_inventory_desc text;
  v_desc_warn boolean;
  v_menu_section_ok boolean;
  v_menu_price_ok boolean;
  v_service_price_ok boolean;
  v_product_desc_ok boolean;
  v_product_name_ok boolean;
  v_can_create_sellable boolean;
  v_can_change_existing boolean;
  v_existing_product public.products%ROWTYPE;
  v_existing_menu public.menu_items%ROWTYPE;
  v_existing_service public.services%ROWTYPE;
  v_is_new_item boolean := false;
  v_link_source_type text;
  v_link_source_id uuid;
  v_fp_exists boolean := false;
  v_fp_batch uuid;
  v_fp_commit_count integer;
  v_err_state text;
  v_err_msg text;
  v_err_detail text;
  v_err_hint text;
BEGIN
  -- 1) Auth before any write or lock
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF p_batch_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- 2) Plain batch read (no lock), plain location read (no lock), permission check
  --    on CURRENT location branch, THEN lock batch FOR UPDATE (re-read) and FOR SHARE location.
  --    Not found and not allowed both return 42501:pos_forbidden.
  SELECT * INTO v_batch
    FROM public.pos_import_batches
   WHERE id = p_batch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  SELECT l.branch_id, (l.status = 'active') INTO v_branch, v_loc_active
    FROM public.inventory_locations l
   WHERE l.id = v_batch.location_id AND l.business_id = v_batch.business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = v_batch.business_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF NOT (public.staff_has_permission(v_batch.business_id, 'pos.import.manage', v_branch)
          AND public.inventory_can_manage(v_batch.business_id, v_branch)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- 3) Lock batch and location only after authz
  SELECT * INTO v_batch
    FROM public.pos_import_batches
   WHERE id = p_batch_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  SELECT l.branch_id, (l.status = 'active') INTO v_branch, v_loc_active
    FROM public.inventory_locations l
   WHERE l.id = v_batch.location_id AND l.business_id = v_batch.business_id
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  -- Re-check authz after lock/re-read (branch/location may change); same 42501.
  IF NOT (public.staff_has_permission(v_batch.business_id, 'pos.import.manage', v_branch)
          AND public.inventory_can_manage(v_batch.business_id, v_branch)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- 4) Whole-business access (both checks with no branch limit)
  v_is_whole_business := public.staff_has_permission(v_batch.business_id, 'pos.import.manage', NULL)
                         AND public.inventory_can_manage(v_batch.business_id, NULL);

  IF v_loc_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Import location is not active' USING ERRCODE = '23514', HINT = 'pos_import_location_inactive';
  END IF;

  -- 6) Batch status / lease
  IF v_batch.status = 'committed' THEN
    RETURN COALESCE(v_batch.summary, '{}'::jsonb) || jsonb_build_object('batch_id', v_batch.id, 'status', 'committed', 'already_committed', true);
  END IF;

  IF v_batch.status = 'committing' AND v_batch.updated_at < now() - interval '15 minutes' THEN
    UPDATE public.pos_import_batches
       SET status = 'failed', summary = COALESCE(summary, '{}'::jsonb) || jsonb_build_object('stale_lease_recovered_at', now())
     WHERE id = v_batch.id;
    v_batch.status := 'failed';
    PERFORM public.pos_audit_write(
      v_batch.business_id, 'pos_import_chunk_failed', 'pos_import_batches', v_batch.id,
      jsonb_build_object('batch_id', v_batch.id, 'reason', 'stale_lease_recovered')
    );
  END IF;

  IF v_batch.status NOT IN ('validated', 'previewed', 'failed', 'committing') THEN
    RAISE EXCEPTION 'Batch is not ready to commit' USING ERRCODE = '23514', HINT = 'pos_import_bad_status';
  END IF;

  -- Fingerprint check at start of EVERY chunk when allow_reimport is not true (before any write).
  v_allow_reimport := COALESCE((v_batch.options -> 'allow_reimport') = 'true'::jsonb, false);
  IF NOT v_allow_reimport AND EXISTS (
    SELECT 1 FROM public.pos_import_committed_files f
     WHERE f.business_id = v_batch.business_id AND f.file_sha256 = v_batch.file_sha256
       AND f.batch_id IS DISTINCT FROM v_batch.id
  ) THEN
    RAISE EXCEPTION 'File already committed for this business'
      USING ERRCODE = '23505', HINT = 'pos_import_file_already_committed';
  END IF;

  -- 295 guard: pending rows must never allow a committed batch/fingerprint.
  IF EXISTS (
    SELECT 1
      FROM public.pos_import_rows r
     WHERE r.batch_id = v_batch.id
       AND r.status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Rows are still pending'
      USING ERRCODE = '23514', HINT = 'pos_import_pending_rows';
  END IF;

  IF v_batch.status <> 'committing' THEN
    UPDATE public.pos_import_batches SET status = 'committing', updated_at = now() WHERE id = v_batch.id;
    v_batch.status := 'committing';
  END IF;

  PERFORM public.pos_audit_write(
    v_batch.business_id, 'pos_import_chunk_started', 'pos_import_batches', v_batch.id,
    jsonb_build_object('batch_id', v_batch.id, 'limit', v_limit)
  );

  -- 7) Context
  v_currency := v_batch.currency;
  v_currency_exp := CASE
    WHEN v_currency IN ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','VUV','XAF','XOF','XPF') THEN 0
    WHEN v_currency IN ('BHD','IQD','JOD','KWD','LYD','OMR','TND') THEN 3
    ELSE 2 END;
  v_allow_reimport := COALESCE((v_batch.options -> 'allow_reimport') = 'true'::jsonb, false);
  SELECT b.organizer_id INTO v_org FROM public.businesses b WHERE b.id = v_batch.business_id;

  -- platform admin exception applies only to organizer role requirement.
  -- Real platform-admin check (249/231 pattern): profiles.role='admin' AND profiles.status='active'.
  v_platform_admin := EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = v_uid AND p.role = 'admin' AND p.status = 'active'
  );
  v_org_role_ok := v_org IS NOT NULL AND (
    v_platform_admin OR public.is_entity_member(v_org, ARRAY['owner','admin','manager','editor'])
  );

  -- 8) Row loop (eligible = valid/warning/draft_incomplete and not yet commit_processed)
  FOR v_row IN
    SELECT * FROM public.pos_import_rows
     WHERE batch_id = v_batch.id
       AND status IN ('valid','warning','draft_incomplete')
       AND NOT (COALESCE(result, '{}'::jsonb) ? 'commit_processed')
     ORDER BY row_number
     FOR UPDATE SKIP LOCKED
     LIMIT v_limit
  LOOP
    v_claimed := v_claimed + 1;
    v_processed := v_processed + 1;
    v_norm := COALESCE(v_row.normalized, '{}'::jsonb);
    v_raw := COALESCE(v_row.raw, '{}'::jsonb);
    v_draft_fields := ARRAY[]::text[];
    v_warnings := ARRAY[]::text[];
    v_errors := ARRAY[]::text[];
    v_stock_applied := false;
    v_stock_skipped := false;
    v_stock_msg := NULL;
    v_match_item_id := NULL;
    v_match_kind := 'none';
    v_item_id := NULL;
    v_sellable_id := NULL;
    v_link_id := NULL;
    v_existing_link := NULL;
    v_is_new_item := false;
    v_desc_warn := false;
    v_inventory_desc := NULL;
    v_sellable_desc := NULL;
    v_force_one_branch_limits := false;

    -- Savepoint per row so one bad row does not abort chunk
    BEGIN
      -- ---- Normalize/validate fundamentals ----
      -- Row contract: Phase 1 CSV mapper emits only canonical keys listed in header.
      -- Missing key and blank value mean the same thing (no value).
      v_kind := NULLIF(lower(btrim(COALESCE(v_norm->>'row_kind', ''))), '');
      IF v_kind IS NULL THEN
        RAISE EXCEPTION 'Unknown row kind' USING ERRCODE = '23514', HINT = 'pos_import_bad_kind';
      END IF;
      IF v_kind NOT IN ('product','menu_item','service','inventory_item') THEN
        IF v_kind = 'vehicle' OR v_kind = 'rental_item' THEN
          RAISE EXCEPTION 'Vehicles/rental items are excluded from import' USING ERRCODE = '23514', HINT = 'pos_import_vehicle_excluded';
        END IF;
        RAISE EXCEPTION 'Unknown row kind' USING ERRCODE = '23514', HINT = 'pos_import_bad_kind';
      END IF;

      v_name := NULLIF(btrim(COALESCE(v_norm->>'name', '')), '');
      v_sku_raw := NULLIF(btrim(COALESCE(v_norm->>'sku', '')), '');
      v_sku := CASE WHEN v_sku_raw IS NULL THEN NULL ELSE lower(v_sku_raw) END;
      v_barcode := NULLIF(btrim(COALESCE(v_norm->>'barcode', '')), '');
      v_desc := NULLIF(btrim(COALESCE(v_norm->>'description', '')), '');
      v_category := NULLIF(btrim(COALESCE(v_norm->>'category', '')), '');
      v_unit := NULLIF(btrim(COALESCE(v_norm->>'unit', '')), '');
      v_item_type := NULLIF(lower(btrim(COALESCE(v_norm->>'item_type', ''))), '');
      v_section_name := NULLIF(btrim(COALESCE(v_norm->>'section', '')), '');
      v_service_category_name := NULLIF(btrim(COALESCE(v_norm->>'service_category', '')), '');
      v_booking_mode := NULLIF(lower(btrim(COALESCE(v_norm->>'booking_mode', ''))), '');
      v_price_type := NULLIF(lower(btrim(COALESCE(v_norm->>'price_type', ''))), '');
      -- Validate against real repo-defined values (services.booking_mode 222; products.price_type schema check).
      IF v_booking_mode IS NOT NULL AND v_booking_mode NOT IN ('timed','date_only') THEN
        RAISE EXCEPTION 'Invalid booking_mode' USING ERRCODE = '23514', HINT = 'pos_import_bad_booking_mode';
      END IF;
      IF v_price_type IS NOT NULL AND v_price_type NOT IN ('one_time','subscription') THEN
        RAISE EXCEPTION 'Invalid price_type' USING ERRCODE = '23514', HINT = 'pos_import_bad_price_type';
      END IF;
      IF v_norm ? 'publish' AND NULLIF(btrim(COALESCE(v_norm->>'publish','')),'') IS NOT NULL THEN
        v_publish := lower(btrim(v_norm->>'publish')) IN ('true','1','yes');
      ELSE
        v_publish := NULL; -- blank/missing => no change on update, default false on create
      END IF;

      -- Fundamentals
      IF v_name IS NULL THEN
        RAISE EXCEPTION 'Missing name' USING ERRCODE = '23514', HINT = 'pos_import_missing_fundamental';
      END IF;
      IF char_length(v_name) > 200 THEN
        RAISE EXCEPTION 'Name too long' USING ERRCODE = '23514', HINT = 'pos_import_bad_name';
      END IF;
      IF v_sku_raw IS NULL AND v_barcode IS NULL THEN
        RAISE EXCEPTION 'Missing SKU and barcode' USING ERRCODE = '23514', HINT = 'pos_import_missing_fundamental';
      END IF;
      IF v_sku_raw IS NOT NULL AND char_length(v_sku_raw) > 64 THEN
        RAISE EXCEPTION 'SKU too long' USING ERRCODE = '23514', HINT = 'pos_import_bad_sku';
      END IF;
      IF v_barcode IS NOT NULL AND char_length(v_barcode) > 64 THEN
        RAISE EXCEPTION 'Barcode too long' USING ERRCODE = '23514', HINT = 'pos_import_bad_barcode';
      END IF;

      -- Q7 item_type
      IF v_item_type IS NULL THEN
        v_item_type := CASE WHEN v_kind IN ('product','menu_item') THEN 'product' ELSE 'supply' END;
      END IF;
      IF v_item_type NOT IN ('product','raw_material','supply','packaging','asset','spare_part','internal') THEN
        RAISE EXCEPTION 'Invalid item_type' USING ERRCODE = '23514', HINT = 'pos_import_bad_item_type';
      END IF;

      IF v_unit IS NULL THEN v_unit := 'piece'; END IF;
      IF char_length(v_unit) < 1 OR char_length(v_unit) > 30 THEN
        RAISE EXCEPTION 'Invalid unit' USING ERRCODE = '23514', HINT = 'pos_import_bad_unit';
      END IF;

      -- Numeric parsing helper logic inline: reject NaN/Infinity, enforce ranges/decimals
      v_cost_text := NULLIF(btrim(COALESCE(v_norm->>'cost_price', '')), '');
      v_price_text := NULLIF(btrim(COALESCE(v_norm->>'selling_price', '')), '');

      -- cost
      v_cost := NULL;
      IF v_cost_text IS NOT NULL THEN
        IF lower(v_cost_text) IN ('nan','inf','+inf','-inf','infinity','+infinity','-infinity') THEN
          RAISE EXCEPTION 'Invalid cost_price' USING ERRCODE = '23514', HINT = 'pos_import_bad_number';
        END IF;
        BEGIN
          v_cost := v_cost_text::numeric;
        EXCEPTION WHEN others THEN
          RAISE EXCEPTION 'Invalid cost_price' USING ERRCODE = '23514', HINT = 'pos_import_bad_number';
        END;
        IF v_cost IS NULL OR v_cost = 'NaN'::numeric OR v_cost = 'Infinity'::numeric OR v_cost = '-Infinity'::numeric THEN
          RAISE EXCEPTION 'Invalid cost_price' USING ERRCODE = '23514', HINT = 'pos_import_bad_number';
        END IF;
        IF v_cost < 0 OR v_cost >= 10000000000::numeric THEN
          RAISE EXCEPTION 'Invalid cost_price' USING ERRCODE = '23514', HINT = 'pos_import_bad_number';
        END IF;
        IF scale(trim_scale(v_cost)) > 4 THEN
          RAISE EXCEPTION 'cost_price has too many decimals' USING ERRCODE = '23514', HINT = 'pos_import_bad_number';
        END IF;
      END IF;

      -- selling/price
      v_sell := NULL;
      IF v_price_text IS NOT NULL THEN
        IF lower(v_price_text) IN ('nan','inf','+inf','-inf','infinity','+infinity','-infinity') THEN
          RAISE EXCEPTION 'Invalid price' USING ERRCODE = '23514', HINT = 'pos_import_bad_number';
        END IF;
        BEGIN
          v_sell := v_price_text::numeric;
        EXCEPTION WHEN others THEN
          RAISE EXCEPTION 'Invalid price' USING ERRCODE = '23514', HINT = 'pos_import_bad_number';
        END;
        IF v_sell IS NULL OR v_sell = 'NaN'::numeric OR v_sell = 'Infinity'::numeric OR v_sell = '-Infinity'::numeric THEN
          RAISE EXCEPTION 'Invalid price' USING ERRCODE = '23514', HINT = 'pos_import_bad_number';
        END IF;
        IF v_sell < 0 OR v_sell >= 10000000000::numeric THEN
          RAISE EXCEPTION 'Invalid price' USING ERRCODE = '23514', HINT = 'pos_import_bad_number';
        END IF;
        -- D3: decimals beyond currency exponent => error
        IF scale(trim_scale(v_sell)) > v_currency_exp THEN
          RAISE EXCEPTION 'Price has too many decimals for currency' USING ERRCODE = '23514', HINT = 'pos_import_bad_price_decimals';
        END IF;
        -- menu/service price range check against numeric(12,2) target when applicable
        -- menu/service sellable price range is enforced as draft reason / price_not_updated for existing sellables (Fix 2).
      END IF;

      -- min_stock/reorder/quantity
      v_min_stock := 0;
      IF NULLIF(btrim(COALESCE(v_norm->>'min_stock','')), '') IS NOT NULL THEN
        IF lower(btrim(v_norm->>'min_stock')) IN ('nan','inf','+inf','-inf','infinity','+infinity','-infinity') THEN
          RAISE EXCEPTION 'Invalid min_stock' USING ERRCODE='23514', HINT='pos_import_bad_number';
        END IF;
        v_min_stock := (v_norm->>'min_stock')::numeric;
        IF v_min_stock = 'NaN'::numeric OR v_min_stock < 0 OR v_min_stock >= 10000000000::numeric OR scale(trim_scale(v_min_stock)) > 3 THEN
          RAISE EXCEPTION 'Invalid min_stock' USING ERRCODE='23514', HINT='pos_import_bad_number';
        END IF;
      END IF;
      v_reorder := NULL;
      IF NULLIF(btrim(COALESCE(v_norm->>'reorder_quantity','')), '') IS NOT NULL THEN
        IF lower(btrim(v_norm->>'reorder_quantity')) IN ('nan','inf','+inf','-inf','infinity','+infinity','-infinity') THEN
          RAISE EXCEPTION 'Invalid reorder_quantity' USING ERRCODE='23514', HINT='pos_import_bad_number';
        END IF;
        v_reorder := (v_norm->>'reorder_quantity')::numeric;
        IF v_reorder = 'NaN'::numeric OR v_reorder < 0 OR v_reorder >= 10000000000::numeric OR scale(trim_scale(v_reorder)) > 3 THEN
          RAISE EXCEPTION 'Invalid reorder_quantity' USING ERRCODE='23514', HINT='pos_import_bad_number';
        END IF;
      END IF;
      v_qty := NULL;
      IF NULLIF(btrim(COALESCE(v_norm->>'opening_stock', '')), '') IS NOT NULL THEN
        IF lower(btrim(v_norm->>'opening_stock')) IN ('nan','inf','+inf','-inf','infinity','+infinity','-infinity') THEN
          RAISE EXCEPTION 'Invalid opening_stock' USING ERRCODE='23514', HINT='pos_import_bad_number';
        END IF;
        v_qty := (v_norm->>'opening_stock')::numeric;
        IF v_qty = 'NaN'::numeric OR v_qty = 'Infinity'::numeric OR v_qty = '-Infinity'::numeric OR v_qty < 0 OR v_qty >= 10000000000::numeric OR scale(trim_scale(v_qty)) > 3 THEN
          RAISE EXCEPTION 'Invalid opening_stock' USING ERRCODE='23514', HINT='pos_import_bad_number';
        END IF;
      END IF;

      -- Description length handling (A: sellable keeps full, inventory blank on NEW with warning; inventory-item-only over limit = error)
      IF v_desc IS NOT NULL AND char_length(v_desc) > 1000 THEN
        IF v_kind = 'inventory_item' THEN
          RAISE EXCEPTION 'Description too long for inventory item' USING ERRCODE='23514', HINT='pos_import_bad_description';
        END IF;
        v_desc_warn := true;
        v_sellable_desc := v_desc;
        v_inventory_desc := NULL; -- new items only; existing unchanged later
      ELSE
        v_sellable_desc := v_desc;
        v_inventory_desc := v_desc;
      END IF;

      -- ---- Match existing inventory item ----
      v_match_item_id := NULL;
      v_match_kind := 'none';
      IF v_sku_raw IS NOT NULL THEN
        SELECT id INTO v_match_item_id
          FROM public.inventory_items
         WHERE business_id = v_batch.business_id
           AND sku IS NOT NULL
           AND lower(sku) = v_sku
         LIMIT 2;
        IF FOUND THEN
          -- ensure unique
          IF (SELECT count(*) FROM public.inventory_items WHERE business_id = v_batch.business_id AND sku IS NOT NULL AND lower(sku) = v_sku) > 1 THEN
            RAISE EXCEPTION 'Ambiguous SKU match' USING ERRCODE='23514', HINT='pos_import_ambiguous_sku';
          END IF;
          SELECT id INTO v_match_item_id FROM public.inventory_items
           WHERE business_id = v_batch.business_id AND sku IS NOT NULL AND lower(sku) = v_sku;
          v_match_kind := 'sku';
          -- Q6: barcode matches same item? no; Q6 says "If barcode matches one existing inventory item but the row's SKU differs..." so check barcodes against other items
          IF v_barcode IS NOT NULL THEN
            IF EXISTS (
              SELECT 1 FROM public.inventory_items
               WHERE business_id = v_batch.business_id AND barcode = v_barcode AND id <> v_match_item_id
            ) THEN
              RAISE EXCEPTION 'Barcode matches a different item than SKU' USING ERRCODE='23514', HINT='barcode_sku_conflict';
            END IF;
          END IF;
        END IF;
      END IF;

      IF v_match_item_id IS NULL AND v_sku_raw IS NULL AND v_barcode IS NOT NULL THEN
        -- barcode secondary only when SKU missing/blank
        SELECT count(*), min(id::text)::uuid INTO v_n, v_match_item_id
          FROM public.inventory_items
         WHERE business_id = v_batch.business_id AND barcode = v_barcode;
        IF v_n > 1 THEN
          RAISE EXCEPTION 'Ambiguous barcode match' USING ERRCODE='23514', HINT='pos_import_ambiguous_barcode';
        ELSIF v_n = 1 THEN
          v_match_kind := 'barcode';
        ELSE
          v_match_item_id := NULL;
          v_match_kind := 'none';
        END IF;
      END IF;

      -- If SKU was provided but not found, check barcode conflict against another item
      IF v_match_item_id IS NULL AND v_sku_raw IS NOT NULL AND v_barcode IS NOT NULL THEN
        SELECT count(*), min(id::text)::uuid INTO v_n, v_item_id
          FROM public.inventory_items
         WHERE business_id = v_batch.business_id AND barcode = v_barcode;
        IF v_n = 1 THEN
          -- barcode matches one existing item but SKU differs (we didn't find by SKU)
          RAISE EXCEPTION 'Barcode matches a different item than SKU' USING ERRCODE='23514', HINT='barcode_sku_conflict';
        ELSIF v_n > 1 THEN
          RAISE EXCEPTION 'Ambiguous barcode match' USING ERRCODE='23514', HINT='pos_import_ambiguous_barcode';
        END IF;
        v_item_id := NULL;
      END IF;

      -- ---- Determine sellable completeness / draft ----
      v_menu_section_ok := true;
      v_menu_price_ok := true;
      v_service_price_ok := true;
      v_product_desc_ok := true;
      v_product_name_ok := true;
      v_section_id := NULL;
      v_service_category_id := NULL;

      IF v_kind = 'menu_item' THEN
        IF v_org IS NULL THEN
          v_draft_fields := array_append(v_draft_fields, 'organizer');
        ELSE
          -- resolve section: CSV section name or batch default? batch options may carry default_section_id/section
          IF v_section_name IS NOT NULL THEN
            SELECT ms.id INTO v_section_id
              FROM public.menu_sections ms
             WHERE ms.organizer_id = v_org AND lower(btrim(ms.name)) = lower(btrim(v_section_name))
             LIMIT 1;
            IF v_section_id IS NULL THEN
              v_draft_fields := array_append(v_draft_fields, 'section');
              v_menu_section_ok := false;
            END IF;
          ELSE
            -- batch default section from options
            IF NULLIF(btrim(COALESCE(v_batch.options->>'default_menu_section_id','')), '') IS NOT NULL THEN
              BEGIN
                v_section_id := (v_batch.options->>'default_menu_section_id')::uuid;
              EXCEPTION WHEN others THEN v_section_id := NULL; END;
              IF v_section_id IS NOT NULL THEN
                PERFORM 1 FROM public.menu_sections ms WHERE ms.id = v_section_id AND ms.organizer_id = v_org;
                IF NOT FOUND THEN v_section_id := NULL; END IF;
              END IF;
            END IF;
            IF v_section_id IS NULL THEN
              v_draft_fields := array_append(v_draft_fields, 'section');
              v_menu_section_ok := false;
            END IF;
          END IF;
        END IF;
        IF v_sell IS NULL THEN
          v_draft_fields := array_append(v_draft_fields, 'price');
          v_menu_price_ok := false;
        ELSIF scale(trim_scale(v_sell)) > 2 THEN
          -- choice A: 3 decimals valid for currency but not storable in numeric(12,2) -> inventory only, draft_incomplete
          v_draft_fields := array_append(v_draft_fields, 'price_precision');
          v_menu_price_ok := false;
        ELSIF v_sell > 999999.99::numeric THEN
          v_draft_fields := array_append(v_draft_fields, 'price_range');
          v_menu_price_ok := false;
        END IF;
        IF char_length(COALESCE(v_sellable_desc,'')) > 500 THEN
          v_draft_fields := array_append(v_draft_fields, 'description_length');
        END IF;
        IF char_length(v_name) < 1 OR char_length(v_name) > 80 THEN
          v_draft_fields := array_append(v_draft_fields, 'name');
        END IF;
      ELSIF v_kind = 'service' THEN
        IF v_org IS NULL THEN
          v_draft_fields := array_append(v_draft_fields, 'organizer');
        END IF;
        IF char_length(v_name) < 1 OR char_length(v_name) > 120 THEN
          v_draft_fields := array_append(v_draft_fields, 'title');
        END IF;
        IF v_sell IS NOT NULL AND scale(trim_scale(v_sell)) > 2 THEN
          v_draft_fields := array_append(v_draft_fields, 'price_precision');
          v_service_price_ok := false;
        END IF;
        IF v_sell IS NOT NULL AND v_sell > 999999.99::numeric THEN
          v_draft_fields := array_append(v_draft_fields, 'price_range');
          v_service_price_ok := false;
        END IF;
        IF char_length(COALESCE(v_sellable_desc,'')) > 2000 THEN
          v_draft_fields := array_append(v_draft_fields, 'description_length');
        END IF;
        -- service category: unknown -> warning, category empty
        IF v_service_category_name IS NOT NULL AND v_org IS NOT NULL THEN
          SELECT sc.id INTO v_service_category_id
            FROM public.service_categories sc
           WHERE sc.organizer_id = v_org
             AND (lower(btrim(sc.slug)) = lower(btrim(v_service_category_name)) OR lower(btrim(sc.title)) = lower(btrim(v_service_category_name)))
           LIMIT 1;
          IF v_service_category_id IS NULL THEN
            v_warnings := array_append(v_warnings, 'unknown_service_category');
          END IF;
        END IF;
      ELSIF v_kind = 'product' THEN
        IF char_length(v_name) < 3 OR char_length(v_name) > 180 THEN
          v_draft_fields := array_append(v_draft_fields, 'name');
          v_product_name_ok := false;
        END IF;
        IF v_sellable_desc IS NULL OR char_length(btrim(v_sellable_desc)) < 20 THEN
          v_draft_fields := array_append(v_draft_fields, 'description');
          v_product_desc_ok := false;
        END IF;
      END IF;

      -- ---- Permissions / scope ----
      v_can_change_existing := v_is_whole_business AND NOT v_force_one_branch_limits;
      v_can_create_sellable := v_is_whole_business AND NOT v_force_one_branch_limits;

      -- ---- Upsert inventory item ----
      IF v_match_item_id IS NOT NULL THEN
        SELECT * INTO v_existing_item FROM public.inventory_items WHERE id = v_match_item_id AND business_id = v_batch.business_id FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Matched inventory item missing' USING ERRCODE='23514', HINT='pos_import_item_missing';
        END IF;
        v_item_id := v_existing_item.id;
        v_is_new_item := false;

        IF NOT v_can_change_existing THEN
          -- one-branch importer: may not change existing item. But may add opening stock if no stock history there.
          v_warnings := array_append(v_warnings, 'existing_item_skipped_one_branch');
        ELSE
          -- whole-business: update allowed fields. Blank cells leave existing values unchanged.
          UPDATE public.inventory_items SET
            name = CASE WHEN v_norm ? 'name' AND NULLIF(btrim(COALESCE(v_norm->>'name','')),'') IS NOT NULL THEN v_name ELSE name END,
            sku = CASE WHEN v_norm ? 'sku' AND NULLIF(btrim(COALESCE(v_norm->>'sku','')),'') IS NOT NULL THEN v_sku_raw ELSE sku END,
            barcode = CASE WHEN v_norm ? 'barcode' AND NULLIF(btrim(COALESCE(v_norm->>'barcode','')),'') IS NOT NULL THEN v_barcode ELSE barcode END,
            category = CASE WHEN v_norm ? 'category' AND NULLIF(btrim(COALESCE(v_norm->>'category','')),'') IS NOT NULL THEN v_category ELSE category END,
            description = CASE WHEN v_desc_warn THEN description WHEN v_norm ? 'description' AND NULLIF(btrim(COALESCE(v_norm->>'description','')),'') IS NOT NULL THEN v_inventory_desc ELSE description END,
            item_type = CASE WHEN v_norm ? 'item_type' AND NULLIF(btrim(COALESCE(v_norm->>'item_type','')),'') IS NOT NULL THEN v_item_type ELSE item_type END,
            unit = CASE WHEN v_norm ? 'unit' AND NULLIF(btrim(COALESCE(v_norm->>'unit','')),'') IS NOT NULL THEN v_unit ELSE unit END,
            cost_price = CASE WHEN v_norm ? 'cost_price' AND NULLIF(btrim(COALESCE(v_norm->>'cost_price','')),'') IS NOT NULL THEN v_cost ELSE cost_price END,
            selling_price = CASE WHEN v_norm ? 'selling_price' AND NULLIF(btrim(COALESCE(v_norm->>'selling_price','')),'') IS NOT NULL THEN v_sell ELSE selling_price END,
            min_stock = CASE WHEN v_norm ? 'min_stock' AND NULLIF(btrim(COALESCE(v_norm->>'min_stock','')),'') IS NOT NULL THEN v_min_stock ELSE min_stock END,
            reorder_quantity = CASE WHEN v_norm ? 'reorder_quantity' AND NULLIF(btrim(COALESCE(v_norm->>'reorder_quantity','')),'') IS NOT NULL THEN v_reorder ELSE reorder_quantity END,
            updated_at = now()
          WHERE id = v_item_id;
        END IF;
      ELSE
        -- create new item; handle concurrent duplicate SKU cleanly
        v_item_id := gen_random_uuid();
        BEGIN
          INSERT INTO public.inventory_items (
            id, business_id, name, sku, barcode, category, description, item_type, unit,
            cost_price, selling_price, min_stock, reorder_quantity, is_active, created_by
          ) VALUES (
            v_item_id, v_batch.business_id, v_name, v_sku_raw, v_barcode, v_category,
            CASE WHEN v_desc_warn THEN NULL ELSE v_inventory_desc END,
            v_item_type, v_unit, v_cost, v_sell, COALESCE(v_min_stock,0), v_reorder, true, v_uid
          );
          v_is_new_item := true;
          IF v_desc_warn THEN
            v_warnings := array_append(v_warnings, 'inventory_description_truncated_due_to_limit');
          END IF;
        EXCEPTION WHEN unique_violation THEN
          -- Concurrent duplicate-SKU insert: apply one-branch limits to the existing item.
          v_item_id := NULL;
          v_is_new_item := false;
          IF v_sku_raw IS NOT NULL THEN
            SELECT i.id INTO v_item_id
              FROM public.inventory_items i
             WHERE i.business_id = v_batch.business_id
               AND i.sku IS NOT NULL
               AND lower(i.sku) = v_sku
             LIMIT 1;
          END IF;
          IF v_item_id IS NULL THEN
            RAISE;
          END IF;
          v_match_kind := 'sku';
          v_force_one_branch_limits := true;
          v_can_change_existing := v_is_whole_business AND NOT v_force_one_branch_limits;
          v_can_create_sellable := v_is_whole_business AND NOT v_force_one_branch_limits;
          v_warnings := array_append(v_warnings, 'existing_item_skipped_one_branch');
          -- do not update existing item; opening stock may still be applied below if no history
        END;
      END IF;

      -- ---- Sellable/link handling ----
      -- Look up existing link/sellable FIRST (Rule 2a). Missing section/price is a draft
      -- reason only when a NEW menu/service would be created. Name 3..180 and description >= 20
      -- apply only when creating a NEW product. Existing sellable with blank fields: update
      -- non-blank fields and end committed (product protection still applies).
      v_sellable_id := NULL;
      v_existing_link := NULL;
      IF v_kind <> 'inventory_item' THEN
        SELECT count(*) INTO v_n
          FROM public.pos_sellable_inventory_links l
         WHERE l.business_id = v_batch.business_id
           AND l.source_type = v_kind
           AND l.inventory_item_id = v_item_id;
        IF v_n > 1 THEN
          RAISE EXCEPTION 'Ambiguous sellable link' USING ERRCODE='23514', HINT='pos_import_ambiguous_link';
        ELSIF v_n = 1 THEN
          SELECT l.* INTO v_existing_link
            FROM public.pos_sellable_inventory_links l
           WHERE l.business_id = v_batch.business_id
             AND l.source_type = v_kind
             AND l.inventory_item_id = v_item_id;
          v_sellable_id := v_existing_link.source_id;
          IF v_kind = 'product' THEN
            PERFORM 1 FROM public.products p WHERE p.id = v_sellable_id AND p.business_id = v_batch.business_id;
            IF NOT FOUND THEN
              RAISE EXCEPTION 'Existing linked sellable not owned by business' USING ERRCODE='23514', HINT='pos_import_link_owner_mismatch';
            END IF;
          ELSIF v_kind = 'menu_item' THEN
            PERFORM 1 FROM public.menu_items mi WHERE mi.id = v_sellable_id AND mi.organizer_id = v_org;
            IF NOT FOUND THEN
              RAISE EXCEPTION 'Existing linked sellable not owned by organizer' USING ERRCODE='23514', HINT='pos_import_link_owner_mismatch';
            END IF;
          ELSIF v_kind = 'service' THEN
            PERFORM 1 FROM public.services s WHERE s.id = v_sellable_id AND s.organizer_id = v_org;
            IF NOT FOUND THEN
              RAISE EXCEPTION 'Existing linked sellable not owned by organizer' USING ERRCODE='23514', HINT='pos_import_link_owner_mismatch';
            END IF;
          END IF;
          -- Existing sellable: remove draft reasons that apply only to NEW creation.
          IF v_kind IN ('menu_item','service') THEN
            v_draft_fields := ARRAY(
              SELECT f FROM unnest(COALESCE(v_draft_fields, ARRAY[]::text[])) AS f
               WHERE f NOT IN ('section','price','price_precision','price_range')
            );
          ELSIF v_kind = 'product' THEN
            v_draft_fields := ARRAY(
              SELECT f FROM unnest(COALESCE(v_draft_fields, ARRAY[]::text[])) AS f
               WHERE f NOT IN ('name','description')
            );
          END IF;
        END IF;

        -- Determine if we can create/change sellable for this row
        IF NOT v_can_create_sellable THEN
          -- one-branch: new row creates inventory item + opening stock only; sellable/link reported as skipped
          IF v_sellable_id IS NULL THEN
            v_warnings := array_append(v_warnings, 'sellable_skipped_one_branch');
          ELSE
            v_warnings := array_append(v_warnings, 'sellable_change_skipped_one_branch');
          END IF;
        ELSE
          -- whole-business: check org role requirement for menu/service creation
          IF v_kind IN ('menu_item','service') AND v_sellable_id IS NULL AND NOT v_org_role_ok THEN
            v_draft_fields := array_append(v_draft_fields, 'organizer_role_required');
          END IF;

          -- draft_incomplete conditions
          IF array_length(v_draft_fields, 1) IS NOT NULL THEN
            -- inventory item only, no sellable, no link
            NULL;
          ELSE
            -- complete sellable row: upsert sellable + link
            IF v_kind = 'product' THEN
              -- existing sellable looked up FIRST (Rule 2a); only lookup if not already found
              IF v_sellable_id IS NULL THEN
                SELECT count(*) INTO v_n
                  FROM public.pos_sellable_inventory_links l
                 WHERE l.business_id = v_batch.business_id AND l.source_type = 'product'
                   AND l.inventory_item_id = v_item_id;
                IF v_n > 1 THEN
                  RAISE EXCEPTION 'Ambiguous sellable link' USING ERRCODE='23514', HINT='pos_import_ambiguous_link';
                ELSIF v_n = 1 THEN
                  SELECT l.* INTO v_existing_link
                    FROM public.pos_sellable_inventory_links l
                   WHERE l.business_id = v_batch.business_id AND l.source_type = 'product'
                     AND l.inventory_item_id = v_item_id;
                  v_sellable_id := v_existing_link.source_id;
                  PERFORM 1 FROM public.products p WHERE p.id = v_sellable_id AND p.business_id = v_batch.business_id;
                  IF NOT FOUND THEN
                    RAISE EXCEPTION 'Existing linked sellable not owned by business' USING ERRCODE='23514', HINT='pos_import_link_owner_mismatch';
                  END IF;
                END IF;
              END IF;

              IF v_sellable_id IS NOT NULL THEN
                SELECT * INTO v_existing_product FROM public.products WHERE id = v_sellable_id FOR UPDATE;
                IF FOUND THEN
                  -- whole-business non-owner, non-platform-admin importer may update only products with status pending_review
                  IF v_existing_product.owner_id <> v_uid AND NOT v_platform_admin AND v_existing_product.status IS DISTINCT FROM 'pending_review' THEN
                    v_warnings := array_append(v_warnings, 'product_update_skipped_status_protected');
                  ELSE
                    IF v_norm ? 'name' AND NULLIF(btrim(COALESCE(v_norm->>'name','')),'') IS NOT NULL
                       AND char_length(btrim(v_norm->>'name')) > 180 THEN
                      v_warnings := array_append(v_warnings, 'name_not_updated');
                    END IF;
                    UPDATE public.products SET
                      name = CASE WHEN v_norm ? 'name' AND NULLIF(btrim(COALESCE(v_norm->>'name','')),'') IS NOT NULL
                                    AND char_length(btrim(v_norm->>'name')) <= 180
                               THEN left(btrim(v_norm->>'name'),180) ELSE name END,
                      description = CASE WHEN v_norm ? 'description' AND v_sellable_desc IS NOT NULL AND char_length(btrim(v_sellable_desc)) >= 20 THEN v_sellable_desc ELSE description END,
                      updated_at = now()
                    WHERE id = v_sellable_id;
                  END IF;
                END IF;
              ELSE
                -- create product
                v_slug_base := regexp_replace(lower(btrim(v_name)), '[^a-z0-9]+', '-', 'g');
                v_slug_base := regexp_replace(v_slug_base, '(^-+|-+$)', '', 'g');
                IF v_slug_base = '' THEN v_slug_base := 'product'; END IF;
                v_slug_base := left(v_slug_base, 80);
                v_sellable_id := gen_random_uuid();
                v_slug := left(v_slug_base || '-' || left(replace(v_sellable_id::text,'-',''), 12), 120);
                -- ensure unique slug platform-wide
                v_i := 0;
                v_try_slug := v_slug;
                LOOP
                  EXIT WHEN NOT EXISTS (SELECT 1 FROM public.products p WHERE p.slug = v_try_slug);
                  v_i := v_i + 1;
                  v_try_slug := left(v_slug_base || '-' || left(replace(v_sellable_id::text,'-',''), 8) || '-' || v_i::text, 120);
                END LOOP;
                v_slug := v_try_slug;
                INSERT INTO public.products (
                  id, owner_id, business_id, name, slug, description, images, price_type, status, created_at, updated_at
                ) VALUES (
                  v_sellable_id, v_uid, v_batch.business_id, left(btrim(v_name),180), v_slug, v_sellable_desc,
                  ARRAY[]::text[], COALESCE(NULLIF(v_price_type,''), 'one_time'), 'pending_review', now(), now()
                );
              END IF;

              IF v_sellable_id IS NOT NULL THEN
                -- upsert link
                SELECT * INTO v_existing_link
                  FROM public.pos_sellable_inventory_links l
                 WHERE l.business_id = v_batch.business_id AND l.source_type='product' AND l.source_id = v_sellable_id
                 FOR UPDATE;
                IF FOUND THEN
                  IF v_existing_link.inventory_item_id IS DISTINCT FROM v_item_id THEN
                    RAISE EXCEPTION 'Existing link points to a different inventory item' USING ERRCODE='23514', HINT='pos_import_link_item_conflict';
                  END IF;
                  UPDATE public.pos_sellable_inventory_links
                     SET default_location_id = v_batch.location_id, is_tracked = true, updated_at = now()
                   WHERE id = v_existing_link.id;
                  v_link_id := v_existing_link.id;
                ELSE
                  INSERT INTO public.pos_sellable_inventory_links (
                    business_id, source_type, source_id, inventory_item_id, default_location_id, is_tracked, created_by
                  ) VALUES (
                    v_batch.business_id, 'product', v_sellable_id, v_item_id, v_batch.location_id, true, v_uid
                  ) RETURNING id INTO v_link_id;
                END IF;
              END IF;

            ELSIF v_kind = 'menu_item' THEN
              -- existing sellable looked up FIRST (Rule 2a); only lookup if not already found
              IF v_sellable_id IS NULL THEN
                SELECT count(*) INTO v_n
                  FROM public.pos_sellable_inventory_links l
                 WHERE l.business_id = v_batch.business_id AND l.source_type = 'menu_item' AND l.inventory_item_id = v_item_id;
                IF v_n > 1 THEN
                  RAISE EXCEPTION 'Ambiguous sellable link' USING ERRCODE='23514', HINT='pos_import_ambiguous_link';
                ELSIF v_n = 1 THEN
                  SELECT l.* INTO v_existing_link
                    FROM public.pos_sellable_inventory_links l
                   WHERE l.business_id = v_batch.business_id AND l.source_type = 'menu_item' AND l.inventory_item_id = v_item_id;
                  v_sellable_id := v_existing_link.source_id;
                  PERFORM 1 FROM public.menu_items mi WHERE mi.id = v_sellable_id AND mi.organizer_id = v_org;
                  IF NOT FOUND THEN
                    RAISE EXCEPTION 'Existing linked sellable not owned by organizer' USING ERRCODE='23514', HINT='pos_import_link_owner_mismatch';
                  END IF;
                END IF;
              END IF;
              IF v_sellable_id IS NOT NULL THEN
                IF v_norm ? 'selling_price' AND NULLIF(btrim(COALESCE(v_norm->>'selling_price','')),'') IS NOT NULL
                   AND v_sell IS NOT NULL AND (scale(trim_scale(v_sell)) > 2 OR v_sell > 999999.99::numeric) THEN
                  v_warnings := array_append(v_warnings, 'price_not_updated');
                END IF;
                UPDATE public.menu_items SET
                  name = CASE WHEN v_norm ? 'name' AND NULLIF(btrim(COALESCE(v_norm->>'name','')),'') IS NOT NULL THEN left(btrim(v_name),80) ELSE name END,
                  description = CASE WHEN v_norm ? 'description' AND NULLIF(btrim(COALESCE(v_norm->>'description','')),'') IS NOT NULL THEN NULLIF(left(COALESCE(v_sellable_desc,''),500),'') ELSE description END,
                  price = CASE WHEN v_sell IS NOT NULL AND scale(trim_scale(v_sell)) <= 2 AND v_sell <= 999999.99::numeric
                                AND v_norm ? 'selling_price' AND NULLIF(btrim(COALESCE(v_norm->>'selling_price','')),'') IS NOT NULL
                           THEN round(v_sell,2) ELSE price END,
                  section_id = COALESCE(v_section_id, section_id),
                  is_active = CASE WHEN v_is_whole_business AND v_publish IS NOT NULL THEN v_publish ELSE is_active END,
                  updated_at = now()
                WHERE id = v_sellable_id AND organizer_id = v_org;
              ELSE
                INSERT INTO public.menu_items (
                  section_id, organizer_id, name, description, price, is_active, position
                ) VALUES (
                  v_section_id, v_org, left(btrim(v_name),80), NULLIF(left(COALESCE(v_sellable_desc,''),500),''),
                  round(v_sell,2), false, 0
                ) RETURNING id INTO v_sellable_id;
                IF v_publish IS TRUE THEN
                  v_warnings := array_append(v_warnings, 'publish_ignored_new_row');
                END IF;
              END IF;
              IF v_sellable_id IS NOT NULL THEN
                SELECT * INTO v_existing_link FROM public.pos_sellable_inventory_links l
                 WHERE l.business_id=v_batch.business_id AND l.source_type='menu_item' AND l.source_id=v_sellable_id FOR UPDATE;
                IF FOUND THEN
                  IF v_existing_link.inventory_item_id IS DISTINCT FROM v_item_id THEN
                    RAISE EXCEPTION 'Existing link points to a different inventory item' USING ERRCODE='23514', HINT='pos_import_link_item_conflict';
                  END IF;
                  UPDATE public.pos_sellable_inventory_links SET default_location_id=v_batch.location_id, is_tracked=true, updated_at=now() WHERE id=v_existing_link.id;
                  v_link_id := v_existing_link.id;
                ELSE
                  INSERT INTO public.pos_sellable_inventory_links (business_id, source_type, source_id, inventory_item_id, default_location_id, is_tracked, created_by)
                  VALUES (v_batch.business_id,'menu_item',v_sellable_id,v_item_id,v_batch.location_id,true,v_uid) RETURNING id INTO v_link_id;
                END IF;
              END IF;

            ELSIF v_kind = 'service' THEN
              IF v_sellable_id IS NULL THEN
                SELECT count(*) INTO v_n
                  FROM public.pos_sellable_inventory_links l
                 WHERE l.business_id = v_batch.business_id AND l.source_type = 'service' AND l.inventory_item_id = v_item_id;
                IF v_n > 1 THEN
                  RAISE EXCEPTION 'Ambiguous sellable link' USING ERRCODE='23514', HINT='pos_import_ambiguous_link';
                ELSIF v_n = 1 THEN
                  SELECT l.* INTO v_existing_link
                    FROM public.pos_sellable_inventory_links l
                   WHERE l.business_id = v_batch.business_id AND l.source_type = 'service' AND l.inventory_item_id = v_item_id;
                  v_sellable_id := v_existing_link.source_id;
                  PERFORM 1 FROM public.services s WHERE s.id = v_sellable_id AND s.organizer_id = v_org;
                  IF NOT FOUND THEN
                    RAISE EXCEPTION 'Existing linked sellable not owned by organizer' USING ERRCODE='23514', HINT='pos_import_link_owner_mismatch';
                  END IF;
                END IF;
              END IF;
              IF v_sellable_id IS NOT NULL THEN
                IF v_norm ? 'selling_price' AND NULLIF(btrim(COALESCE(v_norm->>'selling_price','')),'') IS NOT NULL
                   AND v_sell IS NOT NULL AND (scale(trim_scale(v_sell)) > 2 OR v_sell > 999999.99::numeric) THEN
                  v_warnings := array_append(v_warnings, 'price_not_updated');
                END IF;
                UPDATE public.services SET
                  title = CASE WHEN v_norm ? 'name' AND NULLIF(btrim(COALESCE(v_norm->>'name','')),'') IS NOT NULL THEN left(btrim(v_name),120) ELSE title END,
                  description = CASE WHEN v_norm ? 'description' AND NULLIF(btrim(COALESCE(v_norm->>'description','')),'') IS NOT NULL THEN NULLIF(left(COALESCE(v_sellable_desc,''),2000),'') ELSE description END,
                  price = CASE WHEN v_norm ? 'selling_price' AND NULLIF(btrim(COALESCE(v_norm->>'selling_price','')),'') IS NOT NULL
                                AND v_sell IS NOT NULL AND scale(trim_scale(v_sell)) <= 2 AND v_sell <= 999999.99::numeric
                           THEN round(v_sell,2) ELSE price END,
                  category_id = CASE WHEN v_norm ? 'service_category' THEN (CASE WHEN NULLIF(btrim(COALESCE(v_norm->>'service_category','')),'') IS NOT NULL THEN v_service_category_id ELSE category_id END) ELSE category_id END,
                  is_active = CASE WHEN v_is_whole_business AND v_publish IS NOT NULL THEN v_publish ELSE is_active END,
                  updated_at = now()
                WHERE id = v_sellable_id AND organizer_id = v_org;
              ELSE
                v_slug_base := regexp_replace(lower(btrim(v_name)), '[^a-z0-9]+', '-', 'g');
                v_slug_base := regexp_replace(v_slug_base, '(^-+|-+$)', '', 'g');
                IF v_slug_base = '' THEN v_slug_base := 'service'; END IF;
                v_slug_base := left(v_slug_base, 80);
                v_sellable_id := gen_random_uuid();
                v_try_slug := left(v_slug_base, 120);
                v_i := 0;
                LOOP
                  EXIT WHEN NOT EXISTS (SELECT 1 FROM public.services s WHERE s.organizer_id = v_org AND s.slug = v_try_slug)
                        AND NOT EXISTS (SELECT 1 FROM public.service_categories sc WHERE sc.organizer_id = v_org AND sc.slug = v_try_slug);
                  v_i := v_i + 1;
                  v_try_slug := left(v_slug_base || '-' || v_i::text, 120);
                END LOOP;
                INSERT INTO public.services (
                  id, organizer_id, title, slug, description, price, is_active, category_id, booking_mode, position
                ) VALUES (
                  v_sellable_id, v_org, left(btrim(v_name),120), v_try_slug,
                  NULLIF(left(COALESCE(v_sellable_desc,''),2000),''), CASE WHEN v_sell IS NULL THEN NULL ELSE round(v_sell,2) END,
                  false, v_service_category_id, COALESCE(NULLIF(v_booking_mode,''),'timed'), 0
                );
                IF v_publish IS TRUE THEN
                  v_warnings := array_append(v_warnings, 'publish_ignored_new_row');
                END IF;
              END IF;
              IF v_sellable_id IS NOT NULL THEN
                SELECT * INTO v_existing_link FROM public.pos_sellable_inventory_links l
                 WHERE l.business_id=v_batch.business_id AND l.source_type='service' AND l.source_id=v_sellable_id FOR UPDATE;
                IF FOUND THEN
                  IF v_existing_link.inventory_item_id IS DISTINCT FROM v_item_id THEN
                    RAISE EXCEPTION 'Existing link points to a different inventory item' USING ERRCODE='23514', HINT='pos_import_link_item_conflict';
                  END IF;
                  UPDATE public.pos_sellable_inventory_links SET default_location_id=v_batch.location_id, is_tracked=true, updated_at=now() WHERE id=v_existing_link.id;
                  v_link_id := v_existing_link.id;
                ELSE
                  INSERT INTO public.pos_sellable_inventory_links (business_id, source_type, source_id, inventory_item_id, default_location_id, is_tracked, created_by)
                  VALUES (v_batch.business_id,'service',v_sellable_id,v_item_id,v_batch.location_id,true,v_uid) RETURNING id INTO v_link_id;
                END IF;
              END IF;
            END IF;
          END IF;
        END IF;
      END IF;

      -- ---- Opening stock ----
      IF v_qty IS NOT NULL AND v_qty > 0 THEN
        -- take balance lock FIRST, then check movement history, hold lock until saved
        INSERT INTO public.inventory_balances (item_id, location_id, business_id)
        VALUES (v_item_id, v_batch.location_id, v_batch.business_id)
        ON CONFLICT (item_id, location_id) DO NOTHING;
        SELECT b.item_id INTO v_balance_lock
          FROM public.inventory_balances b
         WHERE b.item_id = v_item_id AND b.location_id = v_batch.location_id
         FOR UPDATE;
        SELECT EXISTS (
          SELECT 1 FROM public.inventory_movements m
           WHERE m.item_id = v_item_id AND m.location_id = v_batch.location_id
           LIMIT 1
        ) INTO v_has_movements;
        IF v_has_movements THEN
          v_stock_skipped := true;
          v_stock_msg := 'Opening stock skipped: item already has movements at this location';
        ELSE
          -- 290 must not change existing item for one-branch importer, but is allowed to add opening stock
          -- if no stock history there. This is allowed. Also for new items allowed.
          PERFORM public.inventory_apply_movement(
            v_batch.business_id, v_item_id, v_batch.location_id,
            'opening', v_qty,
            'POS import ' || v_batch.id::text || ' row ' || v_row.row_number::text,
            v_cost, 'opening', v_batch.id
          );
          v_stock_applied := true;
        END IF;
      ELSIF v_qty IS NOT NULL AND v_qty = 0 THEN
        -- Fix 4: zero => no movement, no error, no wrapper call.
        v_stock_applied := false;
        v_stock_skipped := false;
        v_stock_msg := NULL;
      END IF;

      -- ---- Row outcome ----
      IF array_length(v_draft_fields, 1) IS NOT NULL THEN
        v_sellable_status := 'draft_incomplete';
      ELSE
        v_sellable_status := 'committed';
      END IF;
      -- inventory-item-only rows: valid/committed as appropriate
      IF v_kind = 'inventory_item' THEN
        IF array_length(v_draft_fields, 1) IS NOT NULL THEN
          -- fundamentals missing would have errored above; description over limit already errored for inventory_item kind
          v_sellable_status := 'draft_incomplete';
        ELSE
          v_sellable_status := 'committed';
        END IF;
      END IF;

      v_result := jsonb_build_object(
        'stock_applied', v_stock_applied,
        'stock_skipped_existing', v_stock_skipped,
        'stock_skip_reason', v_stock_msg,
        'draft_incomplete_fields', to_jsonb(COALESCE(v_draft_fields, ARRAY[]::text[])),
        'warnings', to_jsonb(COALESCE(v_warnings, ARRAY[]::text[])),
        'created_inventory_item_id', v_item_id,
        'sellable_id', v_sellable_id,
        'link_id', v_link_id,
        'is_new_item', v_is_new_item,
        'commit_processed', true
      );

      UPDATE public.pos_import_rows
         SET status = CASE WHEN v_sellable_status = 'draft_incomplete' THEN 'draft_incomplete' ELSE 'committed' END,
             match_kind = v_match_kind,
             matched_inventory_item_id = v_item_id,
             matched_sellable_id = v_sellable_id,
             result = v_result,
             updated_at = now()
       WHERE id = v_row.id;

      -- warning rows into pos_import_row_errors? Only if we have warnings/draft fields; keep it simple and record as warnings
      IF array_length(v_warnings, 1) IS NOT NULL THEN
        INSERT INTO public.pos_import_row_errors (batch_id, business_id, row_id, row_number, severity, field, code, message)
        SELECT v_batch.id, v_batch.business_id, v_row.id, v_row.row_number, 'warning', NULL, w, left(w,500)
          FROM unnest(v_warnings) w;
      END IF;
      IF array_length(v_draft_fields, 1) IS NOT NULL THEN
        INSERT INTO public.pos_import_row_errors (batch_id, business_id, row_id, row_number, severity, field, code, message)
        SELECT v_batch.id, v_batch.business_id, v_row.id, v_row.row_number, 'warning', f, 'draft_incomplete', left('Missing or invalid field: ' || f, 500)
          FROM unnest(v_draft_fields) f;
      END IF;

    EXCEPTION WHEN others THEN
      GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT, v_err_detail = PG_EXCEPTION_DETAIL, v_err_hint = PG_EXCEPTION_HINT;
      IF v_err_state IN ('40001','40P01') THEN
        RAISE;
      END IF;
      -- row-level error: mark row error, record error, continue
      UPDATE public.pos_import_rows
         SET status = 'error',
             match_kind = COALESCE(v_match_kind, 'none'),
             result = jsonb_build_object('error', COALESCE(NULLIF(v_err_hint,''), v_err_msg), 'sqlstate', v_err_state, 'commit_processed', true),
             updated_at = now()
       WHERE id = v_row.id;
      INSERT INTO public.pos_import_row_errors (batch_id, business_id, row_id, row_number, severity, field, code, message)
      VALUES (
        v_batch.id, v_batch.business_id, v_row.id, v_row.row_number, 'error', NULL,
        left(COALESCE(NULLIF(v_err_hint,''), 'row_error'), 80),
        left(COALESCE(v_err_msg,'Row failed'), 500)
      );
    END;
  END LOOP;

  -- 9) Heartbeat / batch completion
  UPDATE public.pos_import_batches SET updated_at = now() WHERE id = v_batch.id;

  -- Any remaining eligible rows?
  IF EXISTS (
    SELECT 1 FROM public.pos_import_rows
     WHERE batch_id = v_batch.id
       AND status IN ('valid','warning','draft_incomplete')
       AND NOT (COALESCE(result, '{}'::jsonb) ? 'commit_processed')
     LIMIT 1
  ) THEN
    PERFORM public.pos_audit_write(
      v_batch.business_id, 'pos_import_chunk_completed', 'pos_import_batches', v_batch.id,
      jsonb_build_object('batch_id', v_batch.id, 'processed', v_processed, 'complete', false)
    );
    SELECT COALESCE(jsonb_object_agg(s.status, s.n), '{}'::jsonb) INTO v_counts
      FROM (SELECT status, count(*) AS n FROM public.pos_import_rows WHERE batch_id = v_batch.id GROUP BY status) s;
    RETURN jsonb_build_object('batch_id', v_batch.id, 'status', 'committing', 'processed', v_processed, 'complete', false, 'counts', v_counts);
  END IF;

  -- 10) Finalize batch commit in same transaction
  SELECT COALESCE(jsonb_object_agg(s.status, s.n), '{}'::jsonb) INTO v_counts
    FROM (SELECT status, count(*) AS n FROM public.pos_import_rows WHERE batch_id = v_batch.id GROUP BY status) s;

  SELECT count(*) INTO v_n
    FROM public.pos_import_rows r
   WHERE r.batch_id = v_batch.id
     AND r.status IN ('valid','warning','draft_incomplete')
     AND NOT (COALESCE(r.result, '{}'::jsonb) ? 'commit_processed');
  v_counts := COALESCE(v_counts, '{}'::jsonb) || jsonb_build_object('eligible_unprocessed', v_n);
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Import rows are not fully processed'
      USING ERRCODE = '23514', HINT = 'pos_import_incomplete_rows';
  END IF;

  v_summary := jsonb_build_object(
    'batch_id', v_batch.id,
    'status', 'committed',
    'counts', v_counts,
    'committed_at', now(),
    'committed_by', v_uid
  );

  -- committed_files: normal insert; re-import upsert raising commit_count and last_committed_at
  BEGIN
    IF v_allow_reimport THEN
      INSERT INTO public.pos_import_committed_files (
        business_id, file_sha256, batch_id, committed_by, first_committed_at, last_committed_at, commit_count
      ) VALUES (
        v_batch.business_id, v_batch.file_sha256, v_batch.id, v_uid, now(), now(), 1
      )
      ON CONFLICT (business_id, file_sha256) DO UPDATE SET
        batch_id = EXCLUDED.batch_id,
        committed_by = EXCLUDED.committed_by,
        last_committed_at = now(),
        commit_count = public.pos_import_committed_files.commit_count + 1;
    ELSE
      INSERT INTO public.pos_import_committed_files (
        business_id, file_sha256, batch_id, committed_by, first_committed_at, last_committed_at, commit_count
      ) VALUES (
        v_batch.business_id, v_batch.file_sha256, v_batch.id, v_uid, now(), now(), 1
      );
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'File already committed for this business'
      USING ERRCODE = '23505', HINT = 'pos_import_file_already_committed';
  END;

  UPDATE public.pos_import_batches
     SET status = 'committed', committed_at = now(), expires_at = now() + interval '30 days',
         summary = v_summary, updated_at = now()
   WHERE id = v_batch.id;

  PERFORM public.pos_audit_write(
    v_batch.business_id, 'pos_import_batch_committed', 'pos_import_batches', v_batch.id,
    jsonb_build_object('batch_id', v_batch.id, 'counts', v_counts, 'row_count', v_batch.row_count)
  );
  PERFORM public.pos_audit_write(
    v_batch.business_id, 'pos_import_chunk_completed', 'pos_import_batches', v_batch.id,
    jsonb_build_object('batch_id', v_batch.id, 'processed', v_processed, 'complete', true)
  );

  RETURN v_summary;
END
$fn$;

-- ---------------------------------------------------------------------------
-- 2) Ownership, grants
-- ---------------------------------------------------------------------------
ALTER FUNCTION public.pos_import_commit_chunk(uuid, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_import_commit_chunk(uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_import_commit_chunk(uuid, integer) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) Postcondition: 295 guards present, security shape unchanged, grants tight.
-- ---------------------------------------------------------------------------
DO $post$
DECLARE
  v_fn oid := to_regprocedure('public.pos_import_commit_chunk(uuid,integer)');
  v_def text;
  v_prosecdef boolean;
  v_proconfig text;
  v_pre_prosecdef boolean;
  v_pre_proconfig text;
BEGIN
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_295_POSTCONDITION: pos_import_commit_chunk(uuid,integer) missing after replace';
  END IF;

  SELECT p.prosecdef, COALESCE(array_to_string(p.proconfig, ';'), ''), pg_get_functiondef(p.oid)
    INTO v_prosecdef, v_proconfig, v_def
    FROM pg_proc p WHERE p.oid = v_fn;

  IF position('pos_import_pending_rows' in v_def) = 0 THEN
    RAISE EXCEPTION 'MIGRATION_295_POSTCONDITION: missing pos_import_pending_rows guard';
  END IF;
  IF position('pos_import_incomplete_rows' in v_def) = 0 THEN
    RAISE EXCEPTION 'MIGRATION_295_POSTCONDITION: missing pos_import_incomplete_rows guard';
  END IF;

  v_pre_prosecdef := NULLIF(current_setting('migration_295.pre_prosecdef', true), '')::boolean;
  v_pre_proconfig := COALESCE(current_setting('migration_295.pre_proconfig', true), '');
  IF v_pre_prosecdef IS DISTINCT FROM v_prosecdef THEN
    RAISE EXCEPTION 'MIGRATION_295_POSTCONDITION: prosecdef changed from % to %', v_pre_prosecdef, v_prosecdef;
  END IF;
  IF v_pre_proconfig IS DISTINCT FROM v_proconfig THEN
    RAISE EXCEPTION 'MIGRATION_295_POSTCONDITION: proconfig changed from % to %', v_pre_proconfig, v_proconfig;
  END IF;

  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_fn, 'EXECUTE')
  THEN
    RAISE EXCEPTION 'MIGRATION_295_POSTCONDITION: expected EXECUTE for authenticated+service_role only';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = v_fn AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'MIGRATION_295_POSTCONDITION: PUBLIC EXECUTE still present';
  END IF;
END
$post$;

COMMIT;

NOTIFY pgrst, 'reload schema';
