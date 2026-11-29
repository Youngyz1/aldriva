-- migration_288_pos_phase1_foundation.sql
-- DRAFT ONLY. DO NOT APPLY TO ANY DATABASE WITHOUT OWNER APPROVAL.
--
-- POS Phase 1 / D1: pos_settings, pos_sellable_inventory_links, pos_audit_logs,
-- helpers pos_can_manage/pos_can_view, guard triggers, and RPCs
-- pos_upsert_settings / pos_upsert_sellable_link / pos_unlink_sellable.
--
-- Depends on: 281 (domain CHECK includes pos/supply/loyalty; inventory_apply_movement_core),
-- 287 (pos.* permission keys).
--
-- No RPC in 288 calls inventory_apply_movement_core.
-- D3 (owner-approved): price not exactly representable in business currency must raise
-- an error, never round. No price conversion occurs in 288; conversion is enforced
-- in 289 import and lib/pos/money.ts per Appendix A.
--
-- Currency allow-list (fixed ISO 4217, v1; extend by migration). Exponent 0/2/3 for
-- later use by lib/pos/money.ts:
--   exponent 0: BIF, CLP, DJF, GNF, ISK, JPY, KMF, KRW, PYG, RWF, UGX, VUV, XAF, XOF, XPF
--   exponent 3: BHD, IQD, JOD, KWD, LYD, OMR, TND
--   exponent 2: all other codes in POS_CURRENCY_ALLOWLIST below (standard ISO 4217 active set)
-- TODO(lib/pos/money.ts): keep the currency allow-list and exponent map identical to this
-- migration. Any currency addition requires a migration that updates both the SQL allow-list
-- and lib/pos/money.ts in the same change.
--
-- One transaction. Idempotent where safe.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0) Preflight: 281 + 287 present
-- ---------------------------------------------------------------------------
DO $pre$
DECLARE
  v_domain_def text;
  v_missing_keys text[];
BEGIN
  IF to_regclass('public.businesses') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_288_PRECONDITION: public.businesses missing';
  END IF;
  IF to_regclass('public.inventory_items') IS NULL
     OR to_regclass('public.inventory_locations') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_288_PRECONDITION: inventory tables missing (268 required)';
  END IF;

  SELECT pg_get_constraintdef(c.oid)
    INTO v_domain_def
    FROM pg_constraint c
   WHERE c.conrelid = 'public.staff_permissions'::regclass
     AND c.conname = 'staff_permissions_domain_check';
  IF v_domain_def IS NULL
     OR position('''pos''' in v_domain_def) = 0
     OR position('''supply''' in v_domain_def) = 0
     OR position('''loyalty''' in v_domain_def) = 0 THEN
    RAISE EXCEPTION 'MIGRATION_288_PRECONDITION: 281 domain CHECK not present: %', v_domain_def;
  END IF;

  IF to_regprocedure('public.inventory_apply_movement_core(uuid,uuid,uuid,text,numeric,text,numeric,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_288_PRECONDITION: inventory_apply_movement_core missing (281 required)';
  END IF;

  SELECT array_agg(k) INTO v_missing_keys
  FROM unnest(ARRAY[
    'pos.view','pos.sell','pos.custom_item','pos.discount.override','pos.price.override',
    'pos.refund','pos.void','pos.shift.open','pos.shift.close','pos.shift.manage',
    'pos.sales.view_own','pos.sales.view_all','pos.reports.view','pos.settings.manage','pos.sync.review'
  ]) AS k
  WHERE NOT EXISTS (SELECT 1 FROM public.staff_permissions sp WHERE sp.key = k);
  IF v_missing_keys IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_288_PRECONDITION: missing POS permission keys (287 required): %', v_missing_keys;
  END IF;

  IF to_regprocedure('public.staff_has_permission(uuid,text,uuid)') IS NULL
     OR to_regprocedure('public.is_staff_branch_manager(uuid,uuid)') IS NULL
     OR to_regprocedure('public.is_entity_member(uuid,text[])') IS NULL
     OR to_regprocedure('public.staff_resolve_business_organizer(uuid)') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_288_PRECONDITION: required staff/entity permission helpers missing';
  END IF;
END
$pre$;

-- ---------------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pos_settings (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  currency char(3) NOT NULL,
  prices_include_tax boolean NOT NULL DEFAULT false,
  tax_rate_bps integer NOT NULL DEFAULT 0,
  tax_label text,
  tax_country_code char(2),
  allow_untracked_items boolean NOT NULL DEFAULT false,
  offline_enabled boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_settings_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT pos_settings_tax_rate_check CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  CONSTRAINT pos_settings_tax_label_check CHECK (tax_label IS NULL OR char_length(tax_label) BETWEEN 1 AND 40),
  CONSTRAINT pos_settings_country_check CHECK (tax_country_code IS NULL OR tax_country_code ~ '^[A-Z]{2}$')
);

CREATE TABLE IF NOT EXISTS public.pos_sellable_inventory_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  inventory_item_id uuid,
  default_location_id uuid,
  is_tracked boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_sellable_links_source_key UNIQUE (business_id, source_type, source_id),
  CONSTRAINT pos_sellable_links_type_check CHECK (source_type IN ('product','menu_item','service','rental_item','inventory_item')),
  CONSTRAINT pos_sellable_links_tracked_check CHECK (
    (is_tracked AND inventory_item_id IS NOT NULL AND default_location_id IS NOT NULL)
    OR (NOT is_tracked AND inventory_item_id IS NULL AND default_location_id IS NULL)),
  CONSTRAINT pos_sellable_links_self_check CHECK (source_type <> 'inventory_item' OR source_id = inventory_item_id),
  CONSTRAINT pos_sellable_links_item_fk FOREIGN KEY (inventory_item_id, business_id)
    REFERENCES public.inventory_items (id, business_id) ON DELETE NO ACTION,
  CONSTRAINT pos_sellable_links_location_fk FOREIGN KEY (default_location_id, business_id)
    REFERENCES public.inventory_locations (id, business_id) ON DELETE NO ACTION
);
CREATE INDEX IF NOT EXISTS pos_sellable_links_item_idx ON public.pos_sellable_inventory_links (business_id, inventory_item_id);

CREATE TABLE IF NOT EXISTS public.pos_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  entity_type text,
  entity_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT pos_audit_event_check CHECK (char_length(event_type) BETWEEN 1 AND 80)
);
CREATE INDEX IF NOT EXISTS pos_audit_logs_business_time_idx ON public.pos_audit_logs (business_id, occurred_at DESC);

-- ---------------------------------------------------------------------------
-- 2) updated_at / append-only / guard triggers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pos_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$fn$;

CREATE OR REPLACE FUNCTION public.pos_audit_logs_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  -- Allow DELETE only when parent business row no longer exists (FK cascade).
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = OLD.business_id) THEN
      RAISE EXCEPTION 'pos_audit_logs is append-only'
        USING ERRCODE = '42501', HINT = 'pos_audit_immutable';
    END IF;
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'pos_audit_logs is append-only'
    USING ERRCODE = '42501', HINT = 'pos_audit_immutable';
END
$fn$;

CREATE OR REPLACE FUNCTION public.pos_audit_logs_block_truncate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  RAISE EXCEPTION 'pos_audit_logs is append-only'
    USING ERRCODE = '42501', HINT = 'pos_audit_immutable';
END
$fn$;

CREATE OR REPLACE FUNCTION public.pos_sellable_link_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_org uuid;
  v_exists boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.business_id IS DISTINCT FROM OLD.business_id
       OR NEW.source_type IS DISTINCT FROM OLD.source_type
       OR NEW.source_id IS DISTINCT FROM OLD.source_id THEN
      RAISE EXCEPTION 'pos_sellable_inventory_links business/source are immutable'
        USING ERRCODE = '23514', HINT = 'pos_link_immutable';
    END IF;
  END IF;

  SELECT b.organizer_id INTO v_org
    FROM public.businesses b
   WHERE b.id = NEW.business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not allowed'
      USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  IF v_org IS NULL AND NEW.source_type IN ('menu_item', 'service', 'rental_item') THEN
    RAISE EXCEPTION 'Business has no organizer for organizer-scoped sellable source'
      USING ERRCODE = '23514', HINT = 'pos_business_no_organizer';
  END IF;

  CASE NEW.source_type
    WHEN 'product' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.products p
         WHERE p.id = NEW.source_id AND p.business_id = NEW.business_id
      ) INTO v_exists;
    WHEN 'menu_item' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.menu_items mi
         WHERE mi.id = NEW.source_id AND mi.organizer_id = v_org
      ) INTO v_exists;
    WHEN 'service' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.services s
         WHERE s.id = NEW.source_id AND s.organizer_id = v_org
      ) INTO v_exists;
    WHEN 'inventory_item' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.inventory_items ii
         WHERE ii.id = NEW.source_id AND ii.business_id = NEW.business_id
      ) INTO v_exists;
    WHEN 'rental_item' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.vehicles v
         WHERE v.id = NEW.source_id
           AND v.business_id = NEW.business_id
           AND v.organizer_id = v_org
      ) INTO v_exists;
    ELSE
      RAISE EXCEPTION 'Invalid source type'
        USING ERRCODE = '23514', HINT = 'pos_link_bad_type';
  END CASE;

  IF NOT COALESCE(v_exists, false) THEN
    RAISE EXCEPTION 'Sellable source not found for business'
      USING ERRCODE = '23514', HINT = 'pos_link_source_not_found';
  END IF;

  RETURN NEW;
END
$fn$;

ALTER FUNCTION public.pos_touch_updated_at() OWNER TO postgres;
ALTER FUNCTION public.pos_audit_logs_immutable() OWNER TO postgres;
ALTER FUNCTION public.pos_audit_logs_block_truncate() OWNER TO postgres;
ALTER FUNCTION public.pos_sellable_link_guard() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.pos_touch_updated_at() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_audit_logs_immutable() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_audit_logs_block_truncate() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_sellable_link_guard() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_pos_settings_updated_at ON public.pos_settings;
CREATE TRIGGER trg_pos_settings_updated_at
  BEFORE UPDATE ON public.pos_settings
  FOR EACH ROW EXECUTE FUNCTION public.pos_touch_updated_at();

DROP TRIGGER IF EXISTS trg_pos_sellable_links_guard ON public.pos_sellable_inventory_links;
CREATE TRIGGER trg_pos_sellable_links_guard
  BEFORE INSERT OR UPDATE ON public.pos_sellable_inventory_links
  FOR EACH ROW EXECUTE FUNCTION public.pos_sellable_link_guard();

DROP TRIGGER IF EXISTS trg_pos_sellable_links_updated_at ON public.pos_sellable_inventory_links;
CREATE TRIGGER trg_pos_sellable_links_updated_at
  BEFORE UPDATE ON public.pos_sellable_inventory_links
  FOR EACH ROW EXECUTE FUNCTION public.pos_touch_updated_at();

DROP TRIGGER IF EXISTS trg_pos_audit_logs_immutable ON public.pos_audit_logs;
CREATE TRIGGER trg_pos_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.pos_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.pos_audit_logs_immutable();

DROP TRIGGER IF EXISTS trg_pos_audit_logs_block_truncate ON public.pos_audit_logs;
CREATE TRIGGER trg_pos_audit_logs_block_truncate
  BEFORE TRUNCATE ON public.pos_audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION public.pos_audit_logs_block_truncate();


-- ---------------------------------------------------------------------------
-- 3) Audit write helper (SECURITY DEFINER; no client grants)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pos_audit_write(
  p_business_id uuid,
  p_event_type text,
  p_entity_type text DEFAULT NULL,
  p_entity_id uuid DEFAULT NULL,
  p_details jsonb DEFAULT '{}'::jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_id uuid;
BEGIN
  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'pos_audit_write requires business_id'
      USING ERRCODE = '23514', HINT = 'pos_audit_bad_input';
  END IF;
  IF p_event_type IS NULL OR char_length(p_event_type) < 1 OR char_length(p_event_type) > 80 THEN
    RAISE EXCEPTION 'pos_audit_write invalid event_type'
      USING ERRCODE = '23514', HINT = 'pos_audit_bad_input';
  END IF;

  INSERT INTO public.pos_audit_logs (
    business_id, actor_user_id, event_type, entity_type, entity_id, details
  ) VALUES (
    p_business_id,
    auth.uid(),
    p_event_type,
    p_entity_type,
    p_entity_id,
    COALESCE(p_details, '{}'::jsonb) || jsonb_build_object('via', COALESCE(auth.role(), ''))
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END
$fn$;

ALTER FUNCTION public.pos_audit_write(uuid, text, text, uuid, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_audit_write(uuid, text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) Helpers (STABLE SECURITY INVOKER; pinned search_path)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pos_can_manage(p_business_id uuid, p_branch_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
  SELECT public.is_entity_member(public.staff_resolve_business_organizer(p_business_id), ARRAY['owner','admin','manager'])
      OR public.is_staff_branch_manager(p_business_id, p_branch_id)
      OR public.staff_has_permission(p_business_id, 'pos.settings.manage', p_branch_id);
$fn$;

CREATE OR REPLACE FUNCTION public.pos_can_view(p_business_id uuid, p_branch_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
  SELECT public.pos_can_manage(p_business_id, p_branch_id)
      OR public.staff_has_permission(p_business_id, 'pos.view', p_branch_id)
      OR public.staff_has_permission(p_business_id, 'pos.sell', p_branch_id);
$fn$;

ALTER FUNCTION public.pos_can_manage(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public.pos_can_view(uuid, uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.pos_can_manage(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_can_view(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_can_manage(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_can_view(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5) RLS, privileges, policies
-- ---------------------------------------------------------------------------

ALTER TABLE public.pos_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_sellable_inventory_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.pos_settings, public.pos_sellable_inventory_links, public.pos_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pos_settings, public.pos_sellable_inventory_links, public.pos_audit_logs TO authenticated;
REVOKE ALL ON public.pos_settings, public.pos_sellable_inventory_links FROM service_role;
GRANT ALL ON public.pos_settings, public.pos_sellable_inventory_links TO service_role;
REVOKE ALL ON public.pos_audit_logs FROM service_role;
GRANT SELECT, INSERT ON public.pos_audit_logs TO service_role;

DROP POLICY IF EXISTS pos_settings_select ON public.pos_settings;
CREATE POLICY pos_settings_select ON public.pos_settings
  FOR SELECT TO authenticated
  USING (public.pos_can_view(business_id, NULL));

DROP POLICY IF EXISTS pos_links_select ON public.pos_sellable_inventory_links;
CREATE POLICY pos_links_select ON public.pos_sellable_inventory_links
  FOR SELECT TO authenticated
  USING (public.pos_can_view(business_id, NULL));

DROP POLICY IF EXISTS pos_audit_select ON public.pos_audit_logs;
CREATE POLICY pos_audit_select ON public.pos_audit_logs
  FOR SELECT TO authenticated
  USING (public.pos_can_manage(business_id, NULL));

-- ---------------------------------------------------------------------------
-- 6) RPCs (SECURITY DEFINER; authorize caller/tenant/scope; audit write)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pos_upsert_settings(
  p_business_id uuid,
  p_currency text,
  p_prices_include_tax boolean,
  p_tax_rate_bps integer,
  p_tax_label text,
  p_tax_country_code text,
  p_allow_untracked_items boolean,
  p_offline_enabled boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_currency char(3);
  v_country char(2);
BEGIN
  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT (auth.uid() IS NOT NULL AND public.pos_can_manage(p_business_id, NULL)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  IF p_currency IS NULL OR p_currency !~ '^[A-Za-z]{3}$' THEN
    RAISE EXCEPTION 'Invalid currency' USING ERRCODE = '23514', HINT = 'pos_bad_currency';
  END IF;
  v_currency := upper(p_currency)::char(3);
  -- Fixed ISO 4217 allow-list (v1). Extend by migration. Exponents in header.
  -- TODO(lib/pos/money.ts): keep this list identical to lib/pos/money.ts; update both in same migration.
  IF v_currency NOT IN (
    -- exponent 0
    'BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','VUV','XAF','XOF','XPF',
    -- exponent 3
    'BHD','IQD','JOD','KWD','LYD','OMR','TND',
    -- exponent 2 (common active ISO 4217)
    'AED','AFN','ALL','AMD','ANG','AOA','ARS','AUD','AWG','AZN','BAM','BBD','BDT','BGN','BMD','BND','BOB','BOV','BRL','BSD','BTN','BWP','BYN','BZD',
    'CAD','CDF','CHE','CHF','CHW','COP','COU','CRC','CUP','CVE','CZK',
    'DKK','DOP','DZD',
    'EGP','ERN','ETB','EUR',
    'FJD','FKP',
    'GBP','GEL','GHS','GIP','GMD','GTQ','GYD',
    'HKD','HNL','HTG','HUF',
    'IDR','ILS','INR','IRR',
    'JMD',
    'KES','KGS','KHR','KPW','KYD','KZT',
    'LAK','LBP','LKR','LRD','LSL',
    'MAD','MDL','MGA','MKD','MMK','MNT','MOP','MRU','MUR','MVR','MWK','MXN','MXV','MYR','MZN',
    'NAD','NGN','NIO','NOK','NPR','NZD',
    'PAB','PEN','PGK','PHP','PKR','PLN',
    'QAR',
    'RON','RSD','RUB',
    'SAR','SBD','SCR','SDG','SEK','SGD','SHP','SLE','SOS','SRD','SSP','STN','SVC','SYP','SZL',
    'THB','TJS','TMT','TOP','TRY','TTD','TWD','TZS',
    'UAH','USD','USN','UYU','UYW','UZS',
    'VED','VES','VND',
    'WST',
    'XCD','XCG',
    'YER',
    'ZAR','ZMW','ZWG'
  ) THEN
    RAISE EXCEPTION 'Invalid currency' USING ERRCODE = '23514', HINT = 'pos_bad_currency';
  END IF;
  IF p_tax_rate_bps IS NULL OR p_tax_rate_bps < 0 OR p_tax_rate_bps > 10000 THEN
    RAISE EXCEPTION 'Invalid tax rate' USING ERRCODE = '23514', HINT = 'pos_bad_tax_rate';
  END IF;
  IF p_tax_label IS NOT NULL AND (char_length(p_tax_label) < 1 OR char_length(p_tax_label) > 40) THEN
    RAISE EXCEPTION 'Invalid tax label' USING ERRCODE = '23514', HINT = 'pos_bad_tax_label';
  END IF;
  IF p_tax_country_code IS NULL THEN
    v_country := NULL;
  ELSIF p_tax_country_code !~ '^[A-Za-z]{2}$' THEN
    RAISE EXCEPTION 'Invalid tax country code' USING ERRCODE = '23514', HINT = 'pos_bad_country';
  ELSE
    v_country := upper(p_tax_country_code)::char(2);
  END IF;

  INSERT INTO public.pos_settings (
    business_id, currency, prices_include_tax, tax_rate_bps, tax_label, tax_country_code,
    allow_untracked_items, offline_enabled, created_by
  ) VALUES (
    p_business_id, v_currency, COALESCE(p_prices_include_tax, false), p_tax_rate_bps, p_tax_label, v_country,
    COALESCE(p_allow_untracked_items, false), COALESCE(p_offline_enabled, false), auth.uid()
  )
  ON CONFLICT (business_id) DO UPDATE SET
    currency = EXCLUDED.currency,
    prices_include_tax = EXCLUDED.prices_include_tax,
    tax_rate_bps = EXCLUDED.tax_rate_bps,
    tax_label = EXCLUDED.tax_label,
    tax_country_code = EXCLUDED.tax_country_code,
    allow_untracked_items = EXCLUDED.allow_untracked_items,
    offline_enabled = EXCLUDED.offline_enabled;

  PERFORM public.pos_audit_write(
    p_business_id, 'pos.settings.upsert', 'pos_settings', p_business_id,
    jsonb_build_object(
      'currency', v_currency,
      'prices_include_tax', COALESCE(p_prices_include_tax, false),
      'tax_rate_bps', p_tax_rate_bps,
      'allow_untracked_items', COALESCE(p_allow_untracked_items, false),
      'offline_enabled', COALESCE(p_offline_enabled, false)
    )
  );
END
$fn$;

CREATE OR REPLACE FUNCTION public.pos_upsert_sellable_link(
  p_business_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_inventory_item_id uuid,
  p_default_location_id uuid,
  p_is_tracked boolean
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_id uuid;
BEGIN
  IF p_business_id IS NULL OR p_source_type IS NULL OR p_source_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT (auth.uid() IS NOT NULL AND public.pos_can_manage(p_business_id, NULL)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  IF COALESCE(p_is_tracked, true) THEN
    IF p_inventory_item_id IS NULL OR p_default_location_id IS NULL THEN
      RAISE EXCEPTION 'Tracked link requires inventory item and default location'
        USING ERRCODE = '23514', HINT = 'pos_link_tracked_required';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM public.inventory_locations l
      WHERE l.id = p_default_location_id
        AND l.business_id = p_business_id
        AND l.status = 'active'
    ) THEN
      RAISE EXCEPTION 'Default location must be active and belong to business'
        USING ERRCODE = '23514', HINT = 'pos_link_location_archived';
    END IF;
  END IF;

  INSERT INTO public.pos_sellable_inventory_links (
    business_id, source_type, source_id, inventory_item_id, default_location_id, is_tracked, created_by
  ) VALUES (
    p_business_id, p_source_type, p_source_id, p_inventory_item_id, p_default_location_id, COALESCE(p_is_tracked, true), auth.uid()
  )
  ON CONFLICT (business_id, source_type, source_id) DO UPDATE SET
    inventory_item_id = EXCLUDED.inventory_item_id,
    default_location_id = EXCLUDED.default_location_id,
    is_tracked = EXCLUDED.is_tracked
  RETURNING id INTO v_id;

  PERFORM public.pos_audit_write(
    p_business_id, 'pos.sellable_link.upsert', 'pos_sellable_inventory_links', v_id,
    jsonb_build_object(
      'source_type', p_source_type,
      'source_id', p_source_id,
      'inventory_item_id', p_inventory_item_id,
      'default_location_id', p_default_location_id,
      'is_tracked', COALESCE(p_is_tracked, true)
    )
  );

  RETURN v_id;
END
$fn$;

CREATE OR REPLACE FUNCTION public.pos_unlink_sellable(
  p_business_id uuid,
  p_source_type text,
  p_source_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE
  v_id uuid;
BEGIN
  IF p_business_id IS NULL OR p_source_type IS NULL OR p_source_id IS NULL THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = p_business_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT (auth.uid() IS NOT NULL AND public.pos_can_manage(p_business_id, NULL)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'pos_forbidden';
  END IF;

  DELETE FROM public.pos_sellable_inventory_links l
   WHERE l.business_id = p_business_id
     AND l.source_type = p_source_type
     AND l.source_id = p_source_id
  RETURNING l.id INTO v_id;

  IF v_id IS NOT NULL THEN
    PERFORM public.pos_audit_write(
      p_business_id, 'pos.sellable_link.unlink', 'pos_sellable_inventory_links', v_id,
      jsonb_build_object('source_type', p_source_type, 'source_id', p_source_id)
    );
  END IF;
END
$fn$;

ALTER FUNCTION public.pos_upsert_settings(uuid, text, boolean, integer, text, text, boolean, boolean) OWNER TO postgres;
ALTER FUNCTION public.pos_upsert_sellable_link(uuid, text, uuid, uuid, uuid, boolean) OWNER TO postgres;
ALTER FUNCTION public.pos_unlink_sellable(uuid, text, uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.pos_upsert_settings(uuid, text, boolean, integer, text, text, boolean, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_upsert_sellable_link(uuid, text, uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_unlink_sellable(uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.pos_upsert_settings(uuid, text, boolean, integer, text, text, boolean, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_upsert_sellable_link(uuid, text, uuid, uuid, uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_unlink_sellable(uuid, text, uuid) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
