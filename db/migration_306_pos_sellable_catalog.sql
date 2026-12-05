-- migration_306_pos_sellable_catalog.sql (applied by hand to staging on 2026-12-05)
-- Read function for the POS selling screen: the sellable catalog for one register.
-- pos_sellable_catalog(p_business_id, p_register_id, p_query, p_limit, p_offset) returns jsonb.
-- Why it exists: the Cashier role holds no inventory rights, so a cashier cannot read
-- inventory_items, inventory_balances or inventory_locations directly. This function gives the
-- selling screen exactly what it needs and nothing else, without widening any inventory policy.
-- Access: pos.sell at the register's branch, or POS manage rights, plus an active register.
-- Rows: active inventory items that are not item_type 'internal' and have a selling price.
-- Stock shown = inventory_balances.on_hand at the register's default location (a missing balance
-- row counts as 0). This is the same number pos_create_sale enforces. reserved is not subtracted.
-- Money and quantities leave as text. Read-only: nothing is written.
-- Runs in one transaction. Apply by hand in the STAGING SQL Editor.

BEGIN;

DO $pre$
BEGIN
  IF to_regprocedure('public.pos_create_sale(uuid,uuid,text,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_306_PRECONDITION: migration 303 (pos_create_sale) must be applied first';
  END IF;
  IF to_regprocedure('public.pos_currency_exponent(text)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_306_PRECONDITION: pos_currency_exponent is missing';
  END IF;
  IF to_regclass('public.pos_registers') IS NULL OR to_regclass('public.pos_settings') IS NULL
     OR to_regclass('public.inventory_items') IS NULL OR to_regclass('public.inventory_balances') IS NULL
     OR to_regclass('public.inventory_locations') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_306_PRECONDITION: POS or inventory tables are missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public' AND p.proname = 'pos_sellable_catalog') THEN
    RAISE EXCEPTION 'MIGRATION_306_PRECONDITION: pos_sellable_catalog already exists';
  END IF;
END
$pre$;

CREATE FUNCTION public.pos_sellable_catalog(
  p_business_id uuid,
  p_register_id uuid,
  p_query text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_uid     uuid := auth.uid();
  v_reg     record;
  v_cur     text;
  v_exp     integer;
  v_scale   numeric;
  v_loc_ok  boolean;
  v_q       text := btrim(coalesce(p_query, ''));
  v_like    text;
  v_limit   integer := coalesce(p_limit, 50);
  v_offset  integer := coalesce(p_offset, 0);
  v_all     jsonb;
  v_items   jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'A signed-in user is required'
      USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  -- Unknown register, another business's register and missing rights all answer the same.
  SELECT r.id, r.branch_id, r.default_location_id, r.status INTO v_reg
    FROM public.pos_registers r
   WHERE r.id = p_register_id AND r.business_id = p_business_id;
  IF NOT FOUND
     OR NOT (public.pos_can_manage(p_business_id, v_reg.branch_id)
             OR public.staff_has_permission(p_business_id, 'pos.sell', v_reg.branch_id)) THEN
    RAISE EXCEPTION 'Not allowed'
      USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  IF v_limit < 1 OR v_limit > 50 OR v_offset < 0 OR v_offset > 100000 OR char_length(v_q) > 100 THEN
    RAISE EXCEPTION 'Invalid search or paging'
      USING ERRCODE = '22023', HINT = 'pos_bad_input';
  END IF;

  IF v_reg.status <> 'active' THEN
    RAISE EXCEPTION 'Register is not active'
      USING ERRCODE = '23514', HINT = 'pos_register_inactive';
  END IF;

  SELECT st.currency INTO v_cur FROM public.pos_settings st WHERE st.business_id = p_business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'POS settings are missing'
      USING ERRCODE = '23514', HINT = 'pos_settings_missing';
  END IF;
  v_exp := public.pos_currency_exponent(v_cur);
  IF v_exp IS NULL THEN
    RAISE EXCEPTION 'Unknown currency'
      USING ERRCODE = '23514', HINT = 'pos_bad_currency';
  END IF;
  v_scale := 10::numeric ^ v_exp;

  SELECT (l.status = 'active') INTO v_loc_ok
    FROM public.inventory_locations l
   WHERE l.id = v_reg.default_location_id AND l.business_id = p_business_id;
  v_loc_ok := coalesce(v_loc_ok, false);

  -- Literal match for % _ and backslash in the search text.
  v_like := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');

  -- One extra row tells us whether there is another page.
  SELECT coalesce(jsonb_agg(x.obj ORDER BY x.rnk, x.nm, x.id), '[]'::jsonb) INTO v_all
    FROM (
      SELECT i.id, i.name AS nm,
             CASE WHEN v_q <> '' AND (lower(i.barcode) = lower(v_q) OR lower(i.sku) = lower(v_q))
                  THEN 0 ELSE 1 END AS rnk,
             jsonb_build_object(
               'item_id', i.id::text,
               'name', i.name,
               'sku', i.sku,
               'barcode', i.barcode,
               'unit', i.unit,
               'price_ok', (i.selling_price * v_scale = trunc(i.selling_price * v_scale)),
               'price_minor', CASE WHEN i.selling_price * v_scale = trunc(i.selling_price * v_scale)
                                   THEN trunc(i.selling_price * v_scale)::bigint::text END,
               'on_hand', coalesce(b.on_hand, 0)::text
             ) AS obj
        FROM public.inventory_items i
        LEFT JOIN public.inventory_balances b
               ON b.item_id = i.id AND b.location_id = v_reg.default_location_id
       WHERE i.business_id = p_business_id
         AND i.is_active
         AND i.item_type <> 'internal'
         AND i.selling_price IS NOT NULL
         AND i.selling_price >= 0
         AND (v_q = ''
              OR lower(i.barcode) = lower(v_q)
              OR lower(i.sku) = lower(v_q)
              OR i.name ILIKE '%' || v_like || '%' ESCAPE '\')
       ORDER BY 3, i.name, i.id
       LIMIT v_limit + 1 OFFSET v_offset
    ) x;

  SELECT coalesce(jsonb_agg(t.e ORDER BY t.n), '[]'::jsonb) INTO v_items
    FROM jsonb_array_elements(v_all) WITH ORDINALITY AS t(e, n)
   WHERE t.n <= v_limit;

  RETURN jsonb_build_object(
    'currency', v_cur,
    'exponent', v_exp::text,
    'location_id', v_reg.default_location_id::text,
    'location_active', v_loc_ok,
    'items', v_items,
    'has_more', jsonb_array_length(v_all) > v_limit
  );
END
$fn$;

ALTER FUNCTION public.pos_sellable_catalog(uuid, uuid, text, integer, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_sellable_catalog(uuid, uuid, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pos_sellable_catalog(uuid, uuid, text, integer, integer) FROM anon;
REVOKE ALL ON FUNCTION public.pos_sellable_catalog(uuid, uuid, text, integer, integer) FROM service_role;
GRANT EXECUTE ON FUNCTION public.pos_sellable_catalog(uuid, uuid, text, integer, integer) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
