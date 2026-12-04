-- migration_301_pos_sales.sql (applied by hand to staging on 2026-12-04)
BEGIN;

DO $pre$
BEGIN
  IF to_regclass('public.pos_shifts') IS NULL OR to_regclass('public.pos_registers') IS NULL
     OR to_regclass('public.pos_settings') IS NULL OR to_regclass('public.inventory_items') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_301_PRECONDITION: 288 and 300 must be applied';
  END IF;
END
$pre$;

CREATE TABLE public.pos_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  register_id uuid NOT NULL,
  shift_id uuid NOT NULL,
  branch_id uuid,
  cashier_user_id uuid NOT NULL REFERENCES auth.users(id),
  synced_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'pos',
  offline_origin jsonb,
  status text NOT NULL DEFAULT 'completed',
  currency char(3) NOT NULL,
  prices_include_tax boolean NOT NULL,
  subtotal_minor bigint NOT NULL,
  discount_minor bigint NOT NULL DEFAULT 0,
  tax_minor bigint NOT NULL,
  tip_minor bigint NOT NULL DEFAULT 0,
  total_minor bigint NOT NULL,
  amount_paid_minor bigint NOT NULL,
  change_due_minor bigint NOT NULL DEFAULT 0,
  receipt_number text NOT NULL,
  provisional_receipt_number text,
  idempotency_key text NOT NULL,
  kitchen_order_id uuid,
  sold_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_sales_id_business_key UNIQUE (id, business_id),
  CONSTRAINT pos_sales_receipt_key UNIQUE (business_id, receipt_number),
  CONSTRAINT pos_sales_idempotency_key UNIQUE (business_id, idempotency_key),
  CONSTRAINT pos_sales_source_check CHECK (source IN ('pos','offline_sync','import')),
  CONSTRAINT pos_sales_status_check CHECK (status IN ('completed','voided','partially_refunded','refunded')),
  CONSTRAINT pos_sales_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT pos_sales_offline_origin_check CHECK (offline_origin IS NULL OR jsonb_typeof(offline_origin) = 'object'),
  CONSTRAINT pos_sales_money_check CHECK (
    subtotal_minor >= 0 AND discount_minor >= 0 AND tax_minor >= 0 AND tip_minor >= 0
    AND total_minor >= 0 AND amount_paid_minor >= 0 AND change_due_minor >= 0
    AND discount_minor <= subtotal_minor),
  CONSTRAINT pos_sales_paid_check CHECK (status <> 'completed' OR amount_paid_minor = total_minor),
  CONSTRAINT pos_sales_receipt_check CHECK (char_length(receipt_number) BETWEEN 1 AND 40),
  CONSTRAINT pos_sales_key_check CHECK (char_length(idempotency_key) BETWEEN 8 AND 100),
  CONSTRAINT pos_sales_register_fk FOREIGN KEY (register_id, business_id)
    REFERENCES public.pos_registers (id, business_id),
  CONSTRAINT pos_sales_shift_fk FOREIGN KEY (shift_id, business_id)
    REFERENCES public.pos_shifts (id, business_id),
  CONSTRAINT pos_sales_branch_fk FOREIGN KEY (branch_id, business_id)
    REFERENCES public.business_branches (id, business_id)
);
CREATE UNIQUE INDEX pos_sales_provisional_uq ON public.pos_sales (business_id, provisional_receipt_number)
  WHERE provisional_receipt_number IS NOT NULL;
CREATE INDEX pos_sales_business_time_idx ON public.pos_sales (business_id, created_at DESC);
CREATE INDEX pos_sales_shift_idx ON public.pos_sales (shift_id);
CREATE INDEX pos_sales_cashier_idx ON public.pos_sales (business_id, cashier_user_id, created_at DESC);

CREATE TABLE public.pos_sale_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  line_no integer NOT NULL,
  item_kind text NOT NULL,
  source_id uuid,
  inventory_item_id uuid,
  location_id uuid,
  name_snapshot text NOT NULL,
  sku_snapshot text,
  unit_snapshot text,
  quantity numeric(14,3) NOT NULL,
  unit_price_minor bigint NOT NULL,
  price_overridden boolean NOT NULL DEFAULT false,
  gross_minor bigint NOT NULL,
  discount_minor bigint NOT NULL DEFAULT 0,
  net_minor bigint NOT NULL,
  tax_rate_bps integer NOT NULL,
  tax_minor bigint NOT NULL,
  line_total_minor bigint NOT NULL,
  is_inventory_tracked boolean NOT NULL,
  stock_applied boolean NOT NULL DEFAULT true,
  stock_anomaly_type text,
  inventory_movement_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_sale_items_id_business_key UNIQUE (id, business_id),
  CONSTRAINT pos_sale_items_line_key UNIQUE (sale_id, line_no),
  CONSTRAINT pos_sale_items_kind_check CHECK (item_kind IN ('product','menu_item','service','rental_item','inventory_item','custom')),
  CONSTRAINT pos_sale_items_source_check CHECK ((item_kind = 'custom') = (source_id IS NULL)),
  CONSTRAINT pos_sale_items_name_check CHECK (char_length(name_snapshot) BETWEEN 1 AND 200),
  CONSTRAINT pos_sale_items_qty_check CHECK (quantity > 0),
  CONSTRAINT pos_sale_items_rate_check CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  CONSTRAINT pos_sale_items_money_check CHECK (
    unit_price_minor >= 0 AND gross_minor >= 0 AND discount_minor >= 0 AND net_minor >= 0
    AND tax_minor >= 0 AND line_total_minor >= 0 AND discount_minor <= gross_minor
    AND net_minor = gross_minor - discount_minor),
  CONSTRAINT pos_sale_items_tracked_check CHECK (
    (is_inventory_tracked AND inventory_item_id IS NOT NULL AND location_id IS NOT NULL)
    OR (NOT is_inventory_tracked AND inventory_item_id IS NULL AND location_id IS NULL AND stock_applied = false)),
  CONSTRAINT pos_sale_items_anomaly_check CHECK (stock_anomaly_type IS NULL OR char_length(stock_anomaly_type) BETWEEN 1 AND 80),
  CONSTRAINT pos_sale_items_sale_fk FOREIGN KEY (sale_id, business_id)
    REFERENCES public.pos_sales (id, business_id),
  CONSTRAINT pos_sale_items_item_fk FOREIGN KEY (inventory_item_id, business_id)
    REFERENCES public.inventory_items (id, business_id),
  CONSTRAINT pos_sale_items_location_fk FOREIGN KEY (location_id, business_id)
    REFERENCES public.inventory_locations (id, business_id)
);
CREATE INDEX pos_sale_items_sale_idx ON public.pos_sale_items (sale_id);
CREATE INDEX pos_sale_items_item_idx ON public.pos_sale_items (business_id, inventory_item_id);
CREATE INDEX pos_sale_items_anomaly_idx ON public.pos_sale_items (business_id) WHERE stock_anomaly_type IS NOT NULL;

CREATE TABLE public.pos_sale_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  method text NOT NULL,
  status text NOT NULL DEFAULT 'captured',
  amount_minor bigint NOT NULL,
  tendered_minor bigint,
  change_minor bigint,
  provider text,
  provider_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_sale_payments_id_business_key UNIQUE (id, business_id),
  CONSTRAINT pos_sale_payments_method_check CHECK (method IN
    ('cash','card_external','card_stripe','bank_transfer','mobile_money','crypto','other')),
  CONSTRAINT pos_sale_payments_status_check CHECK (status IN ('captured','pending','failed','cancelled')),
  CONSTRAINT pos_sale_payments_amount_check CHECK (amount_minor > 0),
  CONSTRAINT pos_sale_payments_cash_check CHECK (
    (method = 'cash' AND tendered_minor IS NOT NULL AND tendered_minor >= amount_minor
       AND change_minor = tendered_minor - amount_minor)
    OR (method <> 'cash' AND tendered_minor IS NULL AND change_minor IS NULL)),
  CONSTRAINT pos_sale_payments_ref_check CHECK (
    provider_ref IS NULL OR char_length(provider_ref) BETWEEN 1 AND 120),
  CONSTRAINT pos_sale_payments_ref_required_check CHECK (
    method NOT IN ('bank_transfer','mobile_money')
    OR (provider_ref IS NOT NULL AND char_length(btrim(provider_ref)) >= 3)),
  CONSTRAINT pos_sale_payments_sale_fk FOREIGN KEY (sale_id, business_id)
    REFERENCES public.pos_sales (id, business_id)
);
CREATE INDEX pos_sale_payments_sale_idx ON public.pos_sale_payments (sale_id);

-- Immutability guards (financial records).
CREATE OR REPLACE FUNCTION public.pos_sales_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = OLD.business_id) THEN
      RAISE EXCEPTION 'pos_sales rows cannot be deleted' USING ERRCODE = '42501', HINT = 'pos_sale_immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.business_id, NEW.register_id, NEW.shift_id, NEW.branch_id, NEW.cashier_user_id, NEW.synced_by_user_id,
      NEW.source, NEW.offline_origin, NEW.currency, NEW.prices_include_tax, NEW.subtotal_minor, NEW.discount_minor,
      NEW.tax_minor, NEW.tip_minor, NEW.total_minor, NEW.amount_paid_minor, NEW.change_due_minor,
      NEW.receipt_number, NEW.provisional_receipt_number, NEW.idempotency_key, NEW.sold_at)
     IS DISTINCT FROM
     (OLD.business_id, OLD.register_id, OLD.shift_id, OLD.branch_id, OLD.cashier_user_id, OLD.synced_by_user_id,
      OLD.source, OLD.offline_origin, OLD.currency, OLD.prices_include_tax, OLD.subtotal_minor, OLD.discount_minor,
      OLD.tax_minor, OLD.tip_minor, OLD.total_minor, OLD.amount_paid_minor, OLD.change_due_minor,
      OLD.receipt_number, OLD.provisional_receipt_number, OLD.idempotency_key, OLD.sold_at) THEN
    RAISE EXCEPTION 'Sale record fields cannot change' USING ERRCODE = '42501', HINT = 'pos_sale_immutable';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'completed' AND NEW.status IN ('voided','partially_refunded','refunded'))
    OR (OLD.status = 'partially_refunded' AND NEW.status = 'refunded')) THEN
    RAISE EXCEPTION 'Sale status transition not allowed' USING ERRCODE = '42501', HINT = 'pos_sale_status_transition';
  END IF;
  RETURN NEW;
END
$fn$;

-- Only stock bookkeeping may change on a sale line.
CREATE OR REPLACE FUNCTION public.pos_sale_items_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = OLD.business_id) THEN
      RAISE EXCEPTION 'pos_sale_items rows cannot be deleted' USING ERRCODE = '42501', HINT = 'pos_sale_immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.id, NEW.business_id, NEW.sale_id, NEW.line_no, NEW.item_kind, NEW.source_id, NEW.inventory_item_id,
      NEW.location_id, NEW.name_snapshot, NEW.sku_snapshot, NEW.unit_snapshot, NEW.quantity, NEW.unit_price_minor,
      NEW.price_overridden, NEW.gross_minor, NEW.discount_minor, NEW.net_minor, NEW.tax_rate_bps, NEW.tax_minor,
      NEW.line_total_minor, NEW.is_inventory_tracked)
     IS DISTINCT FROM
     (OLD.id, OLD.business_id, OLD.sale_id, OLD.line_no, OLD.item_kind, OLD.source_id, OLD.inventory_item_id,
      OLD.location_id, OLD.name_snapshot, OLD.sku_snapshot, OLD.unit_snapshot, OLD.quantity, OLD.unit_price_minor,
      OLD.price_overridden, OLD.gross_minor, OLD.discount_minor, OLD.net_minor, OLD.tax_rate_bps, OLD.tax_minor,
      OLD.line_total_minor, OLD.is_inventory_tracked) THEN
    RAISE EXCEPTION 'Sale line fields cannot change' USING ERRCODE = '42501', HINT = 'pos_sale_immutable';
  END IF;
  RETURN NEW;
END
$fn$;

-- A payment changes only while pending (future card flows), and never in money or identity.
CREATE OR REPLACE FUNCTION public.pos_sale_payments_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = OLD.business_id) THEN
      RAISE EXCEPTION 'pos_sale_payments rows cannot be deleted' USING ERRCODE = '42501', HINT = 'pos_sale_immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'A settled payment cannot change' USING ERRCODE = '42501', HINT = 'pos_sale_immutable';
  END IF;
  IF (NEW.id, NEW.business_id, NEW.sale_id, NEW.method, NEW.amount_minor, NEW.tendered_minor, NEW.change_minor)
     IS DISTINCT FROM
     (OLD.id, OLD.business_id, OLD.sale_id, OLD.method, OLD.amount_minor, OLD.tendered_minor, OLD.change_minor) THEN
    RAISE EXCEPTION 'Payment fields cannot change' USING ERRCODE = '42501', HINT = 'pos_sale_immutable';
  END IF;
  RETURN NEW;
END
$fn$;

-- Currency cannot change once any shift or sale exists for the business.
CREATE OR REPLACE FUNCTION public.pos_settings_currency_lock()
RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  IF NEW.currency IS DISTINCT FROM OLD.currency AND (
       EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.business_id = OLD.business_id)
    OR EXISTS (SELECT 1 FROM public.pos_shifts h WHERE h.business_id = OLD.business_id)) THEN
    RAISE EXCEPTION 'Currency cannot change after POS sales or shifts exist' USING ERRCODE = '23514', HINT = 'pos_currency_locked';
  END IF;
  RETURN NEW;
END
$fn$;

ALTER FUNCTION public.pos_sales_guard() OWNER TO postgres;
ALTER FUNCTION public.pos_sale_items_guard() OWNER TO postgres;
ALTER FUNCTION public.pos_sale_payments_guard() OWNER TO postgres;
ALTER FUNCTION public.pos_settings_currency_lock() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_sales_guard(), public.pos_sale_items_guard(),
  public.pos_sale_payments_guard(), public.pos_settings_currency_lock()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_pos_sales_guard BEFORE UPDATE OR DELETE ON public.pos_sales
  FOR EACH ROW EXECUTE FUNCTION public.pos_sales_guard();
CREATE TRIGGER trg_pos_sale_items_guard BEFORE UPDATE OR DELETE ON public.pos_sale_items
  FOR EACH ROW EXECUTE FUNCTION public.pos_sale_items_guard();
CREATE TRIGGER trg_pos_sale_payments_guard BEFORE UPDATE OR DELETE ON public.pos_sale_payments
  FOR EACH ROW EXECUTE FUNCTION public.pos_sale_payments_guard();
CREATE TRIGGER trg_pos_sales_touch BEFORE UPDATE ON public.pos_sales
  FOR EACH ROW EXECUTE FUNCTION public.pos_touch_updated_at();
CREATE TRIGGER trg_pos_settings_currency_lock BEFORE UPDATE OF currency ON public.pos_settings
  FOR EACH ROW EXECUTE FUNCTION public.pos_settings_currency_lock();

ALTER TABLE public.pos_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_sale_payments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.pos_sales, public.pos_sale_items, public.pos_sale_payments
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.pos_sales, public.pos_sale_items, public.pos_sale_payments TO authenticated;
GRANT SELECT ON public.pos_sales, public.pos_sale_items, public.pos_sale_payments TO service_role;

CREATE POLICY pos_sales_select ON public.pos_sales
  FOR SELECT TO authenticated
  USING (
    public.pos_can_manage(business_id, branch_id)
    OR public.staff_has_permission(business_id, 'pos.sales.view_all', branch_id)
    OR (cashier_user_id = auth.uid()
        AND public.staff_has_permission(business_id, 'pos.sales.view_own', branch_id))
  );

-- Items and payments are visible exactly when their sale is visible (RLS on pos_sales applies inside the subquery).
CREATE POLICY pos_sale_items_select ON public.pos_sale_items
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.id = sale_id AND s.business_id = business_id));
CREATE POLICY pos_sale_payments_select ON public.pos_sale_payments
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.id = sale_id AND s.business_id = business_id));

COMMIT;
NOTIFY pgrst, 'reload schema';
