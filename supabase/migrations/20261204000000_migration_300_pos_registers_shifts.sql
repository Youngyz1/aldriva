-- migration_300_pos_registers_shifts.sql (applied by hand to staging on 2026-12-04)
BEGIN;

DO $pre$
BEGIN
  IF to_regclass('public.pos_settings') IS NULL
     OR to_regclass('public.inventory_locations') IS NULL
     OR to_regclass('public.business_branches') IS NULL
     OR to_regclass('public.staff_members') IS NULL
     OR to_regprocedure('public.pos_can_view(uuid,uuid)') IS NULL
     OR to_regprocedure('public.pos_can_manage(uuid,uuid)') IS NULL
     OR to_regprocedure('public.pos_touch_updated_at()') IS NULL THEN
    RAISE EXCEPTION 'MIGRATION_300_PRECONDITION: 288 and its dependencies must be applied';
  END IF;
END
$pre$;

CREATE TABLE public.pos_registers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id uuid,
  default_location_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_registers_id_business_key UNIQUE (id, business_id),
  CONSTRAINT pos_registers_code_key UNIQUE (business_id, code),
  CONSTRAINT pos_registers_code_check CHECK (code ~ '^[A-Z0-9]{1,8}$'),
  CONSTRAINT pos_registers_name_check CHECK (char_length(name) BETWEEN 1 AND 100),
  CONSTRAINT pos_registers_status_check CHECK (status IN ('active','archived')),
  CONSTRAINT pos_registers_branch_fk FOREIGN KEY (branch_id, business_id)
    REFERENCES public.business_branches (id, business_id),
  CONSTRAINT pos_registers_location_fk FOREIGN KEY (default_location_id, business_id)
    REFERENCES public.inventory_locations (id, business_id)
);
CREATE INDEX pos_registers_business_idx ON public.pos_registers (business_id, status);

CREATE TABLE public.pos_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  register_id uuid NOT NULL,
  branch_id uuid,
  cashier_user_id uuid NOT NULL REFERENCES auth.users(id),
  staff_member_id uuid,
  status text NOT NULL DEFAULT 'open',
  currency char(3) NOT NULL,
  opening_float_minor bigint NOT NULL DEFAULT 0,
  expected_cash_minor bigint,
  counted_cash_minor bigint,
  cash_difference_minor bigint,
  difference_reason text,
  open_idempotency_key text NOT NULL,
  close_idempotency_key text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_shifts_id_business_key UNIQUE (id, business_id),
  CONSTRAINT pos_shifts_status_check CHECK (status IN ('open','closed','force_closed')),
  CONSTRAINT pos_shifts_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT pos_shifts_float_check CHECK (opening_float_minor >= 0),
  CONSTRAINT pos_shifts_counted_check CHECK (counted_cash_minor IS NULL OR counted_cash_minor >= 0),
  CONSTRAINT pos_shifts_open_key_check CHECK (char_length(open_idempotency_key) BETWEEN 8 AND 100),
  CONSTRAINT pos_shifts_close_key_check CHECK (close_idempotency_key IS NULL OR char_length(close_idempotency_key) BETWEEN 8 AND 100),
  CONSTRAINT pos_shifts_state_check CHECK (
    (status = 'open' AND closed_at IS NULL AND counted_cash_minor IS NULL
       AND expected_cash_minor IS NULL AND cash_difference_minor IS NULL AND close_idempotency_key IS NULL)
    OR (status <> 'open' AND closed_at IS NOT NULL)),
  CONSTRAINT pos_shifts_closed_math_check CHECK (
    status <> 'closed'
    OR (counted_cash_minor IS NOT NULL AND expected_cash_minor IS NOT NULL
        AND cash_difference_minor = counted_cash_minor - expected_cash_minor)),
  CONSTRAINT pos_shifts_difference_reason_check CHECK (
    cash_difference_minor IS NULL OR cash_difference_minor = 0
    OR (difference_reason IS NOT NULL AND char_length(btrim(difference_reason)) BETWEEN 3 AND 500)),
  CONSTRAINT pos_shifts_register_fk FOREIGN KEY (register_id, business_id)
    REFERENCES public.pos_registers (id, business_id),
  CONSTRAINT pos_shifts_branch_fk FOREIGN KEY (branch_id, business_id)
    REFERENCES public.business_branches (id, business_id),
  CONSTRAINT pos_shifts_staff_fk FOREIGN KEY (staff_member_id, business_id)
    REFERENCES public.staff_members (id, business_id) ON DELETE SET NULL (staff_member_id)
);
CREATE UNIQUE INDEX pos_shifts_open_key_uq ON public.pos_shifts (business_id, open_idempotency_key);
CREATE UNIQUE INDEX pos_shifts_close_key_uq ON public.pos_shifts (business_id, close_idempotency_key)
  WHERE close_idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX pos_shifts_one_open_per_register ON public.pos_shifts (register_id) WHERE status = 'open';
CREATE INDEX pos_shifts_cashier_idx ON public.pos_shifts (business_id, cashier_user_id, opened_at DESC);
CREATE INDEX pos_shifts_register_idx ON public.pos_shifts (register_id, opened_at DESC);

CREATE TABLE public.pos_receipt_sequences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  register_id uuid NOT NULL,
  period_key text NOT NULL,
  next_value bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pos_receipt_sequences_key UNIQUE (business_id, register_id, period_key),
  CONSTRAINT pos_receipt_sequences_period_check CHECK (period_key ~ '^[0-9]{4}$'),
  CONSTRAINT pos_receipt_sequences_next_check CHECK (next_value >= 1),
  CONSTRAINT pos_receipt_sequences_register_fk FOREIGN KEY (register_id, business_id)
    REFERENCES public.pos_registers (id, business_id)
);

ALTER TABLE public.pos_settings
  ADD COLUMN IF NOT EXISTS receipt_header text,
  ADD COLUMN IF NOT EXISTS receipt_footer text;
ALTER TABLE public.pos_settings
  ADD CONSTRAINT pos_settings_receipt_header_check CHECK (receipt_header IS NULL OR char_length(receipt_header) <= 300),
  ADD CONSTRAINT pos_settings_receipt_footer_check CHECK (receipt_footer IS NULL OR char_length(receipt_footer) <= 300);

-- Guard: a register's location must belong to the business, be active when set,
-- and match the register's branch when the register is branch-scoped.
CREATE OR REPLACE FUNCTION public.pos_register_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
DECLARE v_branch uuid; v_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.business_id IS DISTINCT FROM OLD.business_id THEN
    RAISE EXCEPTION 'Register business cannot change' USING ERRCODE = '23514', HINT = 'pos_register_business_immutable';
  END IF;
  SELECT l.branch_id, l.status INTO v_branch, v_status
    FROM public.inventory_locations l
   WHERE l.id = NEW.default_location_id AND l.business_id = NEW.business_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Location not found for this business' USING ERRCODE = '23514', HINT = 'pos_register_location_invalid';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.default_location_id IS DISTINCT FROM OLD.default_location_id)
     AND v_status <> 'active' THEN
    RAISE EXCEPTION 'Location is archived' USING ERRCODE = '23514', HINT = 'pos_register_location_archived';
  END IF;
  IF NEW.branch_id IS NOT NULL AND v_branch IS DISTINCT FROM NEW.branch_id THEN
    RAISE EXCEPTION 'Location branch does not match register branch' USING ERRCODE = '23514', HINT = 'pos_register_branch_mismatch';
  END IF;
  RETURN NEW;
END
$fn$;

-- Guard: a closed shift never changes; identity columns of an open shift never change.
CREATE OR REPLACE FUNCTION public.pos_shift_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = OLD.business_id) THEN
      RAISE EXCEPTION 'pos_shifts rows cannot be deleted' USING ERRCODE = '42501', HINT = 'pos_shift_immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'A closed shift cannot change' USING ERRCODE = '42501', HINT = 'pos_shift_immutable';
  END IF;
  IF NEW.business_id IS DISTINCT FROM OLD.business_id OR NEW.register_id IS DISTINCT FROM OLD.register_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id OR NEW.cashier_user_id IS DISTINCT FROM OLD.cashier_user_id
     OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.opening_float_minor IS DISTINCT FROM OLD.opening_float_minor
     OR NEW.opened_at IS DISTINCT FROM OLD.opened_at OR NEW.open_idempotency_key IS DISTINCT FROM OLD.open_idempotency_key THEN
    RAISE EXCEPTION 'Shift identity cannot change' USING ERRCODE = '42501', HINT = 'pos_shift_identity_immutable';
  END IF;
  RETURN NEW;
END
$fn$;

ALTER FUNCTION public.pos_register_guard() OWNER TO postgres;
ALTER FUNCTION public.pos_shift_guard() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.pos_register_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.pos_shift_guard() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_pos_registers_guard BEFORE INSERT OR UPDATE OF business_id, branch_id, default_location_id
  ON public.pos_registers FOR EACH ROW EXECUTE FUNCTION public.pos_register_guard();
CREATE TRIGGER trg_pos_shifts_guard BEFORE UPDATE OR DELETE
  ON public.pos_shifts FOR EACH ROW EXECUTE FUNCTION public.pos_shift_guard();
CREATE TRIGGER trg_pos_registers_touch BEFORE UPDATE ON public.pos_registers
  FOR EACH ROW EXECUTE FUNCTION public.pos_touch_updated_at();
CREATE TRIGGER trg_pos_shifts_touch BEFORE UPDATE ON public.pos_shifts
  FOR EACH ROW EXECUTE FUNCTION public.pos_touch_updated_at();
CREATE TRIGGER trg_pos_receipt_sequences_touch BEFORE UPDATE ON public.pos_receipt_sequences
  FOR EACH ROW EXECUTE FUNCTION public.pos_touch_updated_at();

ALTER TABLE public.pos_registers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_receipt_sequences ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.pos_registers, public.pos_shifts, public.pos_receipt_sequences
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.pos_registers, public.pos_shifts TO authenticated;
GRANT SELECT ON public.pos_registers, public.pos_shifts TO service_role;
-- pos_receipt_sequences: no policies and no client or service grants. Only definer functions touch it.

CREATE POLICY pos_registers_select ON public.pos_registers
  FOR SELECT TO authenticated
  USING (public.pos_can_view(business_id, branch_id));

CREATE POLICY pos_shifts_select ON public.pos_shifts
  FOR SELECT TO authenticated
  USING (
    public.pos_can_manage(business_id, branch_id)
    OR public.staff_has_permission(business_id, 'pos.shift.manage', branch_id)
    OR (cashier_user_id = auth.uid() AND public.pos_can_view(business_id, branch_id))
  );

COMMIT;
NOTIFY pgrst, 'reload schema';
