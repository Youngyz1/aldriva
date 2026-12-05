-- migration_303_pos_create_sale.sql (applied by hand to staging on 2026-12-05)
-- Adds the only write path for sales: pos_create_sale, plus the helper pos_currency_exponent.
-- pos_create_sale is SECURITY DEFINER, owned by postgres, executable by authenticated only.
-- It is the ONLY caller of inventory_apply_movement_core for POS. The core has no permission
-- check of its own, so every check (caller, shift, business, branch, location, permission)
-- happens in this function BEFORE the first stock call (pos-design.md section 13, core-call gate).
-- Money and quantities arrive and leave as text, never as JSON numbers.
-- Phase 2 scope: inventory items and custom lines; one payment (cash or card_external); no tip.
-- Online path only. Offline sale sync is Phase 7.
--
-- Input
--   p_lines   jsonb array, 1 to 100 objects:
--     { "kind": "inventory_item" (default) | "custom",
--       "item_id": "<uuid>"              (inventory_item),
--       "name": "<text>"                 (custom),
--       "quantity": "2" | "1.5"          (text, up to 3 decimals),
--       "unit_price_minor": "1500"       (text; custom: required; inventory_item: price override),
--       "discount_minor": "100" }        (text, optional)
--   p_payment jsonb object:
--     { "method": "cash" | "card_external", "tendered_minor": "5000" (cash only),
--       "provider_ref": "<text>" (optional) }
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
BEGIN
  IF to_regclass('public.pos_registers') IS NULL
     OR to_regclass('public.pos_shifts') IS NULL
     OR to_regclass('public.pos_sales') IS NULL
     OR to_regclass('public.pos_sale_items') IS NULL
     OR to_regclass('public.pos_sale_payments') IS NULL
     OR to_regclass('public.pos_receipt_sequences') IS NULL
     OR to_regclass('public.pos_settings') IS NULL
     OR to_regclass('public.inventory_items') IS NULL
     OR to_regclass('public.inventory_locations') IS NULL
     OR to_regclass('public.inventory_balances') IS NULL
     OR to_regprocedure('public.pos_open_shift(uuid,uuid,text,text)') IS NULL
     OR to_regprocedure('public.staff_has_permission(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public.pos_audit_write(uuid,text,text,uuid,jsonb)') IS NULL
     OR to_regprocedure('public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_303_PRECONDITION: 281, 288, 300, 301 and 302 must be applied';
  END IF;
  IF to_regprocedure('public.pos_currency_exponent(text)') IS NOT NULL
     OR to_regprocedure('public.pos_create_sale(uuid,uuid,text,jsonb,jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_303_PRECONDITION: one of the 303 functions already exists';
  END IF;
END
$pre$;

-- 1) Currency exponent helper ------------------------------------------------
-- Same groups as lib/pos/money.ts. The allow-list itself is enforced where the currency is
-- written (pos_upsert_settings, migration 288), so any other valid code has exponent 2.
-- Returns NULL for a value that is not a three-letter code.
CREATE FUNCTION public.pos_currency_exponent(p_currency text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
  SELECT CASE
    WHEN upper(p_currency) IN ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','VUV','XAF','XOF','XPF') THEN 0
    WHEN upper(p_currency) IN ('BHD','IQD','JOD','KWD','LYD','OMR','TND') THEN 3
    WHEN upper(p_currency) ~ '^[A-Z]{3}$' THEN 2
    ELSE NULL
  END
$fn$;

-- 2) Create a sale -----------------------------------------------------------
CREATE FUNCTION public.pos_create_sale(
  p_business_id uuid,
  p_shift_id uuid,
  p_idempotency_key text,
  p_lines jsonb,
  p_payment jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_uid uuid;
  v_existing public.pos_sales%ROWTYPE;
  v_shift public.pos_shifts%ROWTYPE;
  v_reg public.pos_registers%ROWTYPE;
  v_item public.inventory_items%ROWTYPE;
  v_loc uuid;
  v_loc_status text;
  v_loc_branch uuid;
  v_cur char(3);
  v_incl boolean;
  v_rate integer;
  v_untracked_ok boolean;
  v_exp integer;
  v_scale numeric;
  v_n integer;
  v_i integer;
  v_detail text;
  v_line jsonb;
  v_kind text;
  v_item_id uuid;
  v_name text;
  v_qty numeric;
  v_price numeric;
  v_unit bigint;
  v_has_price boolean;
  v_overridden boolean;
  v_disc bigint;
  v_gross numeric;
  v_gross_b bigint;
  v_net bigint;
  v_tax bigint;
  v_lt bigint;
  v_calc jsonb := '[]'::jsonb;
  v_sum_gross bigint := 0;
  v_sum_disc bigint := 0;
  v_sum_tax bigint := 0;
  v_sum_total bigint := 0;
  v_method text;
  v_tendered bigint;
  v_change bigint := 0;
  v_ref text;
  v_short jsonb := '[]'::jsonb;
  v_on_hand numeric;
  v_sale_id uuid := gen_random_uuid();
  v_year text;
  v_seq bigint;
  v_receipt text;
  v_mov jsonb := '{}'::jsonb;
  v_mid uuid;
  v_sold timestamptz;
  v_lines_count integer;
  r record;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR p_business_id IS NULL OR p_shift_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 100
     OR p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array'
     OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100
     OR p_payment IS NULL OR jsonb_typeof(p_payment) <> 'object' THEN
    RAISE EXCEPTION 'Invalid sale details' USING ERRCODE = '23514', HINT = 'pos_bad_input';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('pos_create_sale:' || p_business_id::text || ':' || p_idempotency_key, 0));

  -- Replay first: a retry must return the original sale even if the shift has closed since.
  -- The same key with different lines still returns the original sale (approved decision).
  SELECT * INTO v_existing FROM public.pos_sales s
   WHERE s.business_id = p_business_id AND s.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.cashier_user_id <> v_uid THEN
      RAISE EXCEPTION 'Request key already used' USING ERRCODE = '23505', HINT = 'pos_key_conflict';
    END IF;
    SELECT count(*) INTO v_lines_count FROM public.pos_sale_items i WHERE i.sale_id = v_existing.id;
    RETURN jsonb_build_object(
      'id', v_existing.id, 'receipt_number', v_existing.receipt_number, 'status', v_existing.status,
      'currency', v_existing.currency,
      'subtotal_minor', v_existing.subtotal_minor::text, 'discount_minor', v_existing.discount_minor::text,
      'tax_minor', v_existing.tax_minor::text, 'tip_minor', v_existing.tip_minor::text,
      'total_minor', v_existing.total_minor::text, 'amount_paid_minor', v_existing.amount_paid_minor::text,
      'change_due_minor', v_existing.change_due_minor::text,
      'line_count', v_lines_count, 'sold_at', v_existing.sold_at, 'replayed', true);
  END IF;

  -- Shift: lock the row BEFORE checking that it is open, so a sale and a close cannot cross.
  SELECT * INTO v_shift FROM public.pos_shifts h
   WHERE h.id = p_shift_id AND h.business_id = p_business_id
   FOR UPDATE;
  IF NOT FOUND OR v_shift.cashier_user_id <> v_uid
     OR NOT public.staff_has_permission(p_business_id, 'pos.sell', v_shift.branch_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF v_shift.status <> 'open' THEN
    RAISE EXCEPTION 'Shift is not open' USING ERRCODE = '23514', HINT = 'pos_shift_not_open';
  END IF;

  SELECT * INTO v_reg FROM public.pos_registers g
   WHERE g.id = v_shift.register_id AND g.business_id = p_business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF v_reg.status <> 'active' THEN
    RAISE EXCEPTION 'Register is archived' USING ERRCODE = '23514', HINT = 'pos_register_inactive';
  END IF;

  SELECT st.currency, st.prices_include_tax, st.tax_rate_bps, st.allow_untracked_items
    INTO v_cur, v_incl, v_rate, v_untracked_ok
    FROM public.pos_settings st WHERE st.business_id = p_business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POS settings are missing' USING ERRCODE = '23514', HINT = 'pos_settings_missing';
  END IF;
  IF v_cur <> v_shift.currency THEN
    RAISE EXCEPTION 'Shift currency does not match the POS currency' USING ERRCODE = '23514', HINT = 'pos_currency_mismatch';
  END IF;
  v_exp := public.pos_currency_exponent(v_cur::text);
  IF v_exp IS NULL THEN
    RAISE EXCEPTION 'Unknown currency' USING ERRCODE = '23514', HINT = 'pos_bad_currency';
  END IF;
  v_scale := 10::numeric ^ v_exp;

  -- The stock location is always the register's default location, never a caller input.
  -- Lock order (pos-design.md section 7): shift row, then location FOR SHARE, then balances in id order.
  SELECT l.status, l.branch_id INTO v_loc_status, v_loc_branch
    FROM public.inventory_locations l
   WHERE l.id = v_reg.default_location_id AND l.business_id = p_business_id
   FOR SHARE;
  IF NOT FOUND OR (v_reg.branch_id IS NOT NULL AND v_loc_branch IS DISTINCT FROM v_reg.branch_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF v_loc_status <> 'active' THEN
    RAISE EXCEPTION 'Location is archived' USING ERRCODE = '23514', HINT = 'pos_location_archived';
  END IF;
  v_loc := v_reg.default_location_id;

  -- Lines ----------------------------------------------------------------------
  v_n := jsonb_array_length(p_lines);
  FOR v_i IN 0 .. v_n - 1 LOOP
    v_line := p_lines -> v_i;
    v_detail := jsonb_build_object('line_no', v_i + 1)::text;
    IF jsonb_typeof(v_line) <> 'object' THEN
      RAISE EXCEPTION 'Invalid line' USING ERRCODE = '23514', HINT = 'pos_bad_input', DETAIL = v_detail;
    END IF;
    v_kind := coalesce(v_line ->> 'kind', 'inventory_item');
    IF v_kind NOT IN ('inventory_item', 'custom') THEN
      RAISE EXCEPTION 'Invalid line kind' USING ERRCODE = '23514', HINT = 'pos_bad_input', DETAIL = v_detail;
    END IF;

    IF jsonb_typeof(v_line -> 'quantity') IS DISTINCT FROM 'string'
       OR (v_line ->> 'quantity') !~ '^[0-9]{1,6}(\.[0-9]{1,3})?$' THEN
      RAISE EXCEPTION 'Invalid quantity' USING ERRCODE = '23514', HINT = 'pos_bad_input', DETAIL = v_detail;
    END IF;
    v_qty := (v_line ->> 'quantity')::numeric;
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Invalid quantity' USING ERRCODE = '23514', HINT = 'pos_bad_input', DETAIL = v_detail;
    END IF;

    v_has_price := (v_line -> 'unit_price_minor') IS NOT NULL
                   AND jsonb_typeof(v_line -> 'unit_price_minor') <> 'null';
    IF v_has_price AND (jsonb_typeof(v_line -> 'unit_price_minor') <> 'string'
                        OR (v_line ->> 'unit_price_minor') !~ '^[0-9]{1,12}$') THEN
      RAISE EXCEPTION 'Invalid price' USING ERRCODE = '23514', HINT = 'pos_bad_input', DETAIL = v_detail;
    END IF;

    v_disc := 0;
    IF (v_line -> 'discount_minor') IS NOT NULL AND jsonb_typeof(v_line -> 'discount_minor') <> 'null' THEN
      IF jsonb_typeof(v_line -> 'discount_minor') <> 'string'
         OR (v_line ->> 'discount_minor') !~ '^[0-9]{1,12}$' THEN
        RAISE EXCEPTION 'Invalid discount' USING ERRCODE = '23514', HINT = 'pos_bad_input', DETAIL = v_detail;
      END IF;
      v_disc := (v_line ->> 'discount_minor')::bigint;
      IF v_disc > 0 AND NOT public.staff_has_permission(p_business_id, 'pos.discount.override', v_shift.branch_id) THEN
        RAISE EXCEPTION 'Discounts need permission' USING ERRCODE = '42501', HINT = 'pos_discount_forbidden', DETAIL = v_detail;
      END IF;
    END IF;

    v_item_id := NULL;
    v_overridden := false;
    v_item := NULL;
    IF v_kind = 'custom' THEN
      IF NOT public.staff_has_permission(p_business_id, 'pos.custom_item', v_shift.branch_id) THEN
        RAISE EXCEPTION 'Custom items need permission' USING ERRCODE = '42501', HINT = 'pos_custom_forbidden', DETAIL = v_detail;
      END IF;
      IF NOT v_untracked_ok THEN
        RAISE EXCEPTION 'Custom items are turned off for this business' USING ERRCODE = '23514', HINT = 'pos_untracked_disabled', DETAIL = v_detail;
      END IF;
      v_name := btrim(coalesce(v_line ->> 'name', ''));
      IF char_length(v_name) NOT BETWEEN 1 AND 200 OR NOT v_has_price THEN
        RAISE EXCEPTION 'Invalid custom item' USING ERRCODE = '23514', HINT = 'pos_bad_input', DETAIL = v_detail;
      END IF;
      v_unit := (v_line ->> 'unit_price_minor')::bigint;
    ELSE
      IF jsonb_typeof(v_line -> 'item_id') IS DISTINCT FROM 'string'
         OR (v_line ->> 'item_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Invalid item' USING ERRCODE = '23514', HINT = 'pos_bad_input', DETAIL = v_detail;
      END IF;
      v_item_id := (v_line ->> 'item_id')::uuid;
      SELECT * INTO v_item FROM public.inventory_items i
       WHERE i.id = v_item_id AND i.business_id = p_business_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Item not found' USING ERRCODE = '23514', HINT = 'pos_item_not_found', DETAIL = v_detail;
      END IF;
      IF NOT v_item.is_active THEN
        RAISE EXCEPTION 'Item is inactive' USING ERRCODE = '23514', HINT = 'pos_item_inactive', DETAIL = v_detail;
      END IF;
      IF v_item.item_type = 'internal' THEN
        RAISE EXCEPTION 'Item cannot be sold' USING ERRCODE = '23514', HINT = 'pos_item_not_sellable', DETAIL = v_detail;
      END IF;
      v_name := v_item.name;
      IF v_has_price THEN
        IF NOT public.staff_has_permission(p_business_id, 'pos.price.override', v_shift.branch_id) THEN
          RAISE EXCEPTION 'Price changes need permission' USING ERRCODE = '42501', HINT = 'pos_price_override_forbidden', DETAIL = v_detail;
        END IF;
        v_unit := (v_line ->> 'unit_price_minor')::bigint;
        v_overridden := true;
      ELSE
        IF v_item.selling_price IS NULL THEN
          RAISE EXCEPTION 'Item has no price' USING ERRCODE = '23514', HINT = 'pos_price_missing', DETAIL = v_detail;
        END IF;
        v_price := v_item.selling_price * v_scale;
        IF v_price <> trunc(v_price) THEN
          RAISE EXCEPTION 'Price has more decimals than the currency allows' USING ERRCODE = '23514', HINT = 'pos_price_not_representable', DETAIL = v_detail;
        END IF;
        IF v_price > 999999999999 THEN
          RAISE EXCEPTION 'Amount is too large' USING ERRCODE = '23514', HINT = 'pos_amount_too_large', DETAIL = v_detail;
        END IF;
        v_unit := v_price::bigint;
      END IF;
    END IF;

    -- Money, section 5.2: numeric math, half away from zero (numeric round()).
    v_gross := round(v_unit::numeric * v_qty);
    IF v_gross > 1000000000000000 THEN
      RAISE EXCEPTION 'Amount is too large' USING ERRCODE = '23514', HINT = 'pos_amount_too_large', DETAIL = v_detail;
    END IF;
    v_gross_b := v_gross::bigint;
    IF v_disc > v_gross_b THEN
      RAISE EXCEPTION 'Discount is larger than the line' USING ERRCODE = '23514', HINT = 'pos_discount_too_large', DETAIL = v_detail;
    END IF;
    v_net := v_gross_b - v_disc;
    IF v_incl THEN
      v_lt := v_net;
      v_tax := v_net - round(v_net::numeric * 10000 / (10000 + v_rate))::bigint;
    ELSE
      v_tax := round(v_net::numeric * v_rate / 10000)::bigint;
      v_lt := v_net + v_tax;
    END IF;

    v_sum_gross := v_sum_gross + v_gross_b;
    v_sum_disc := v_sum_disc + v_disc;
    v_sum_tax := v_sum_tax + v_tax;
    v_sum_total := v_sum_total + v_lt;

    v_calc := v_calc || jsonb_build_object(
      'line_no', v_i + 1, 'kind', v_kind, 'item_id', v_item_id, 'name', v_name,
      'sku', CASE WHEN v_kind = 'custom' THEN NULL ELSE v_item.sku END,
      'unit', CASE WHEN v_kind = 'custom' THEN NULL ELSE v_item.unit END,
      'qty', v_qty, 'unit_price', v_unit, 'overridden', v_overridden,
      'gross', v_gross_b, 'discount', v_disc, 'net', v_net, 'tax', v_tax, 'total', v_lt);
  END LOOP;

  -- No bigint overflow: each line gross <= 1e15, tax <= net, at most 100 lines.
  IF v_sum_total <= 0 THEN
    RAISE EXCEPTION 'The sale total is zero' USING ERRCODE = '23514', HINT = 'pos_zero_total';
  END IF;

  -- Payment (one, exactly the sale total) ----------------------------------------
  v_method := p_payment ->> 'method';
  IF v_method IS NULL OR v_method NOT IN ('cash', 'card_external') THEN
    RAISE EXCEPTION 'Payment method not available' USING ERRCODE = '23514', HINT = 'pos_bad_payment';
  END IF;
  v_ref := nullif(btrim(coalesce(p_payment ->> 'provider_ref', '')), '');
  IF v_ref IS NOT NULL AND char_length(v_ref) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Invalid payment reference' USING ERRCODE = '23514', HINT = 'pos_bad_payment';
  END IF;
  IF v_method = 'cash' THEN
    IF jsonb_typeof(p_payment -> 'tendered_minor') IS DISTINCT FROM 'string'
       OR (p_payment ->> 'tendered_minor') !~ '^[0-9]{1,15}$' THEN
      RAISE EXCEPTION 'Invalid cash tendered' USING ERRCODE = '23514', HINT = 'pos_bad_payment';
    END IF;
    v_tendered := (p_payment ->> 'tendered_minor')::bigint;
    IF v_tendered < v_sum_total THEN
      RAISE EXCEPTION 'Cash tendered is less than the total' USING ERRCODE = '23514', HINT = 'pos_tender_short';
    END IF;
    v_change := v_tendered - v_sum_total;
  ELSE
    IF (p_payment -> 'tendered_minor') IS NOT NULL AND jsonb_typeof(p_payment -> 'tendered_minor') <> 'null' THEN
      RAISE EXCEPTION 'A card payment has no tendered amount' USING ERRCODE = '23514', HINT = 'pos_bad_payment';
    END IF;
  END IF;

  -- Stock check for every tracked line in one pass; list every short item ------------
  -- Balances are locked FOR UPDATE in item-id order (one fixed location). No inventory row is
  -- written here: a missing balance row counts as 0 on hand. The core stays the final backstop.
  FOR r IN
    SELECT x.item_id, max(x.name) AS name, sum(x.qty) AS qty
      FROM jsonb_to_recordset(v_calc) AS x(line_no integer, kind text, item_id uuid, name text, qty numeric)
     WHERE x.kind = 'inventory_item'
     GROUP BY x.item_id
     ORDER BY x.item_id
  LOOP
    SELECT b.on_hand INTO v_on_hand FROM public.inventory_balances b
     WHERE b.item_id = r.item_id AND b.location_id = v_loc
     FOR UPDATE;
    IF NOT FOUND THEN
      v_on_hand := 0;
    END IF;
    IF v_on_hand < r.qty THEN
      v_short := v_short || jsonb_build_object(
        'item_id', r.item_id, 'name', r.name, 'requested', r.qty::text, 'available', v_on_hand::text);
    END IF;
  END LOOP;
  IF jsonb_array_length(v_short) > 0 THEN
    RAISE EXCEPTION 'Not enough stock' USING ERRCODE = '23514', HINT = 'pos_stock_short', DETAIL = v_short::text;
  END IF;

  -- Receipt number: per register, per UTC year, e.g. MAIN-2026-000123 ---------------------
  v_year := to_char(now() AT TIME ZONE 'UTC', 'YYYY');
  INSERT INTO public.pos_receipt_sequences (business_id, register_id, period_key, next_value)
  VALUES (p_business_id, v_reg.id, v_year, 2)
  ON CONFLICT (business_id, register_id, period_key)
  DO UPDATE SET next_value = public.pos_receipt_sequences.next_value + 1
  RETURNING next_value - 1 INTO v_seq;
  v_receipt := v_reg.code || '-' || v_year || '-' || lpad(v_seq::text, 6, '0');

  -- Writes (one transaction: any error below rolls the whole sale back) ------------------
  INSERT INTO public.pos_sales (
    id, business_id, register_id, shift_id, branch_id, cashier_user_id, currency, prices_include_tax,
    subtotal_minor, discount_minor, tax_minor, tip_minor, total_minor, amount_paid_minor,
    change_due_minor, receipt_number, idempotency_key
  ) VALUES (
    v_sale_id, p_business_id, v_reg.id, v_shift.id, v_shift.branch_id, v_uid, v_cur, v_incl,
    v_sum_gross, v_sum_disc, v_sum_tax, 0, v_sum_total, v_sum_total,
    v_change, v_receipt, p_idempotency_key
  ) RETURNING sold_at INTO v_sold;

  -- Stock movements through the core, sorted by (item, line) = the one lock order.
  FOR r IN
    SELECT x.line_no, x.item_id, x.qty
      FROM jsonb_to_recordset(v_calc) AS x(line_no integer, kind text, item_id uuid, qty numeric)
     WHERE x.kind = 'inventory_item'
     ORDER BY x.item_id, x.line_no
  LOOP
    v_mid := public.inventory_apply_movement_core(
      p_business_id, r.item_id, v_loc, 'sold', -r.qty, 'POS sale ' || v_receipt, NULL, 'pos_sale', v_sale_id);
    v_mov := v_mov || jsonb_build_object(r.line_no::text, v_mid);
  END LOOP;

  FOR r IN
    SELECT * FROM jsonb_to_recordset(v_calc) AS x(
      line_no integer, kind text, item_id uuid, name text, sku text, unit text, qty numeric,
      unit_price bigint, overridden boolean, gross bigint, discount bigint, net bigint,
      tax bigint, total bigint)
     ORDER BY x.line_no
  LOOP
    INSERT INTO public.pos_sale_items (
      business_id, sale_id, line_no, item_kind, source_id, inventory_item_id, location_id,
      name_snapshot, sku_snapshot, unit_snapshot, quantity, unit_price_minor, price_overridden,
      gross_minor, discount_minor, net_minor, tax_rate_bps, tax_minor, line_total_minor,
      is_inventory_tracked, stock_applied, inventory_movement_id
    ) VALUES (
      p_business_id, v_sale_id, r.line_no, r.kind, r.item_id,
      CASE WHEN r.kind = 'inventory_item' THEN r.item_id ELSE NULL END,
      CASE WHEN r.kind = 'inventory_item' THEN v_loc ELSE NULL END,
      r.name, r.sku, r.unit, r.qty, r.unit_price, r.overridden,
      r.gross, r.discount, r.net, v_rate, r.tax, r.total,
      (r.kind = 'inventory_item'), (r.kind = 'inventory_item'),
      nullif(v_mov ->> r.line_no::text, '')::uuid
    );
  END LOOP;

  INSERT INTO public.pos_sale_payments (
    business_id, sale_id, method, status, amount_minor, tendered_minor, change_minor, provider_ref
  ) VALUES (
    p_business_id, v_sale_id, v_method, 'captured', v_sum_total,
    CASE WHEN v_method = 'cash' THEN v_tendered ELSE NULL END,
    CASE WHEN v_method = 'cash' THEN v_change ELSE NULL END,
    v_ref
  );

  PERFORM public.pos_audit_write(
    p_business_id, 'pos.sale.create', 'pos_sales', v_sale_id,
    jsonb_build_object('receipt_number', v_receipt, 'register_id', v_reg.id, 'shift_id', v_shift.id,
                       'total_minor', v_sum_total::text, 'method', v_method, 'lines', v_n)
  );

  RETURN jsonb_build_object(
    'id', v_sale_id, 'receipt_number', v_receipt, 'status', 'completed', 'currency', v_cur,
    'subtotal_minor', v_sum_gross::text, 'discount_minor', v_sum_disc::text,
    'tax_minor', v_sum_tax::text, 'tip_minor', '0', 'total_minor', v_sum_total::text,
    'amount_paid_minor', v_sum_total::text, 'change_due_minor', v_change::text,
    'line_count', v_n, 'sold_at', v_sold, 'replayed', false
  );
END
$fn$;

-- Ownership and grants ---------------------------------------------------------
ALTER FUNCTION public.pos_currency_exponent(text) OWNER TO postgres;
ALTER FUNCTION public.pos_create_sale(uuid, uuid, text, jsonb, jsonb) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.pos_currency_exponent(text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_create_sale(uuid, uuid, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.pos_create_sale(uuid, uuid, text, jsonb, jsonb) TO authenticated;

DO $post$
BEGIN
  IF to_regprocedure('public.pos_currency_exponent(text)') IS NULL
     OR to_regprocedure('public.pos_create_sale(uuid,uuid,text,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_303_POSTCONDITION: functions missing';
  END IF;
  IF has_function_privilege('anon', 'public.pos_create_sale(uuid,uuid,text,jsonb,jsonb)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.pos_create_sale(uuid,uuid,text,jsonb,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.pos_create_sale(uuid,uuid,text,jsonb,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MIGRATION_303_POSTCONDITION: grants are not as expected on pos_create_sale';
  END IF;
  IF has_function_privilege('anon', 'public.pos_currency_exponent(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.pos_currency_exponent(text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.pos_currency_exponent(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MIGRATION_303_POSTCONDITION: pos_currency_exponent must not be callable by clients';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
