-- Migration 198: Table & Menu QR Codes, Dine-In Ordering, and Waiter Confirmation
-- Phase: Phases 5-6 (Table & Menu QR Codes)
-- Additive only. Backward-compatible with existing order paths.

BEGIN;

-- ── 1. Extensions ─────────────────────────────────────────────────────────────
-- Ensure pgcrypto exists in extensions schema for cryptographically secure random bytes
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ── 2. Helper function to generate URL-safe random codes ─────────────────────
CREATE OR REPLACE FUNCTION public.generate_qr_short_code()
RETURNS text
LANGUAGE plpgsql
VOLATILE
AS $$
BEGIN
  -- 6 random bytes hex-encoded is 12 characters (minimum 8 chars required)
  RETURN lower(encode(extensions.gen_random_bytes(6), 'hex'));
END;
$$;

-- ── 3. public.business_tables ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.business_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 50),
  position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT business_tables_business_label_unique UNIQUE (business_id, label)
);

CREATE INDEX IF NOT EXISTS idx_business_tables_business_id
  ON public.business_tables(business_id);
CREATE INDEX IF NOT EXISTS idx_business_tables_business_position
  ON public.business_tables(business_id, position);

-- ── 4. public.qr_redirect_codes ──────────────────────────────────────────────
-- The short code itself is the secret. Regenerate = deactivate old row + insert new row.
CREATE TABLE IF NOT EXISTS public.qr_redirect_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (char_length(code) >= 8),
  target_type text NOT NULL CHECK (target_type IN ('menu', 'table')),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  table_id uuid NULL REFERENCES public.business_tables(id) ON DELETE CASCADE,
  is_active boolean NOT NULL DEFAULT true,
  deactivated_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT qr_redirect_table_check CHECK (
    (target_type = 'menu' AND table_id IS NULL)
    OR (target_type = 'table' AND table_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_qr_redirect_codes_lookup
  ON public.qr_redirect_codes(code) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_qr_redirect_codes_business
  ON public.qr_redirect_codes(business_id);
CREATE INDEX IF NOT EXISTS idx_qr_redirect_codes_table
  ON public.qr_redirect_codes(table_id) WHERE table_id IS NOT NULL;

-- ── 5. public.table_sessions ─────────────────────────────────────────────────
-- Created lazily upon first order submission (POST), NOT on GET /q/<code>.
-- Customer guest session token is generated here.
CREATE TABLE IF NOT EXISTS public.table_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id uuid NOT NULL REFERENCES public.business_tables(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  session_token text NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(24), 'hex'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'bill_requested', 'paid', 'closed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_table_sessions_table_active
  ON public.table_sessions(table_id) WHERE status IN ('active', 'bill_requested');
CREATE INDEX IF NOT EXISTS idx_table_sessions_business
  ON public.table_sessions(business_id);
CREATE INDEX IF NOT EXISTS idx_table_sessions_token
  ON public.table_sessions(session_token);

-- ── 6. public.businesses: table_ordering_mode ────────────────────────────────
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS table_ordering_mode text NOT NULL DEFAULT 'order_pay_later';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.businesses'::regclass
       AND conname = 'businesses_table_ordering_mode_check'
  ) THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT businesses_table_ordering_mode_check
      CHECK (table_ordering_mode IN ('menu_only', 'order_pay_later', 'pay_online_first'))
      NOT VALID;
    ALTER TABLE public.businesses
      VALIDATE CONSTRAINT businesses_table_ordering_mode_check;
  END IF;
END;
$$;

-- ── 7. public.orders: dine_in extensions ─────────────────────────────────────
-- Add columns (nullable / with defaults, completely backward-compatible)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS table_id uuid NULL REFERENCES public.business_tables(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS table_session_id uuid NULL REFERENCES public.table_sessions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS table_label text NULL,
  ADD COLUMN IF NOT EXISTS dine_in_confirmation text NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS dine_in_declined_reason text NULL;

CREATE INDEX IF NOT EXISTS idx_orders_table_session_id
  ON public.orders(table_session_id) WHERE table_session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_table_id
  ON public.orders(table_id) WHERE table_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_dine_in_pending
  ON public.orders(business_id, created_at) WHERE dine_in_confirmation = 'pending';

-- Update fulfilment_type check to include 'dine_in' via NOT VALID + VALIDATE
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.orders'::regclass
       AND conname = 'orders_fulfilment_type_check'
  ) THEN
    ALTER TABLE public.orders DROP CONSTRAINT orders_fulfilment_type_check;
  END IF;

  ALTER TABLE public.orders
    ADD CONSTRAINT orders_fulfilment_type_check
    CHECK (fulfilment_type IN ('pickup', 'delivery', 'dine_in'))
    NOT VALID;
  ALTER TABLE public.orders
    VALIDATE CONSTRAINT orders_fulfilment_type_check;
END;
$$;

-- Update delivery address required check to allow dine_in via NOT VALID + VALIDATE
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.orders'::regclass
       AND conname = 'orders_delivery_address_required'
  ) THEN
    ALTER TABLE public.orders DROP CONSTRAINT orders_delivery_address_required;
  END IF;

  ALTER TABLE public.orders
    ADD CONSTRAINT orders_delivery_address_required
    CHECK (
      (fulfilment_type = 'delivery' AND delivery_address IS NOT NULL AND length(trim(delivery_address)) > 0)
      OR (fulfilment_type IN ('pickup', 'dine_in'))
    )
    NOT VALID;
  ALTER TABLE public.orders
    VALIDATE CONSTRAINT orders_delivery_address_required;
END;
$$;

-- Add dine_in_confirmation check via NOT VALID + VALIDATE
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.orders'::regclass
       AND conname = 'orders_dine_in_confirmation_check'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_dine_in_confirmation_check
      CHECK (dine_in_confirmation IN ('not_applicable', 'pending', 'confirmed', 'declined'))
      NOT VALID;
    ALTER TABLE public.orders
      VALIDATE CONSTRAINT orders_dine_in_confirmation_check;
  END IF;
END;
$$;

-- Make customer_phone optional for dine_in only, maintaining requirement for pickup/delivery
ALTER TABLE public.orders ALTER COLUMN customer_phone DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.orders'::regclass
       AND conname = 'orders_phone_required_by_fulfilment'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_phone_required_by_fulfilment
      CHECK (
        fulfilment_type = 'dine_in'
        OR (customer_phone IS NOT NULL AND length(btrim(customer_phone)) > 0)
      )
      NOT VALID;
    ALTER TABLE public.orders
      VALIDATE CONSTRAINT orders_phone_required_by_fulfilment;
  END IF;
END;
$$;

-- ── 8. Row Level Security & Permissions ──────────────────────────────────────
ALTER TABLE public.business_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_redirect_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.table_sessions ENABLE ROW LEVEL SECURITY;

-- Revoke blanket public and client privileges
REVOKE ALL ON TABLE public.business_tables, public.qr_redirect_codes, public.table_sessions FROM anon, authenticated;
GRANT ALL ON TABLE public.business_tables, public.qr_redirect_codes, public.table_sessions TO service_role;

-- Authenticated staff permissions (scoped via business organizer membership)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.business_tables TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.qr_redirect_codes TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.table_sessions TO authenticated;

-- business_tables policies
DROP POLICY IF EXISTS "Staff can view business tables" ON public.business_tables;
CREATE POLICY "Staff can view business tables"
  ON public.business_tables FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.businesses b
       WHERE b.id = business_tables.business_id
         AND (
           public.is_entity_member(b.organizer_id, ARRAY['owner','admin','manager','editor','finance','viewer'])
           OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin' AND profiles.status = 'active')
         )
    )
  );

DROP POLICY IF EXISTS "Staff can manage business tables" ON public.business_tables;
CREATE POLICY "Staff can manage business tables"
  ON public.business_tables FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.businesses b
       WHERE b.id = business_tables.business_id
         AND (
           public.is_entity_member(b.organizer_id, ARRAY['owner','admin','manager'])
           OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin' AND profiles.status = 'active')
         )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.businesses b
       WHERE b.id = business_tables.business_id
         AND (
           public.is_entity_member(b.organizer_id, ARRAY['owner','admin','manager'])
           OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin' AND profiles.status = 'active')
         )
    )
  );

-- qr_redirect_codes policies
DROP POLICY IF EXISTS "Staff can view qr redirect codes" ON public.qr_redirect_codes;
CREATE POLICY "Staff can view qr redirect codes"
  ON public.qr_redirect_codes FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.businesses b
       WHERE b.id = qr_redirect_codes.business_id
         AND (
           public.is_entity_member(b.organizer_id, ARRAY['owner','admin','manager','editor','finance','viewer'])
           OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin' AND profiles.status = 'active')
         )
    )
  );

DROP POLICY IF EXISTS "Staff can manage qr redirect codes" ON public.qr_redirect_codes;
CREATE POLICY "Staff can manage qr redirect codes"
  ON public.qr_redirect_codes FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.businesses b
       WHERE b.id = qr_redirect_codes.business_id
         AND (
           public.is_entity_member(b.organizer_id, ARRAY['owner','admin','manager'])
           OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin' AND profiles.status = 'active')
         )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.businesses b
       WHERE b.id = qr_redirect_codes.business_id
         AND (
           public.is_entity_member(b.organizer_id, ARRAY['owner','admin','manager'])
           OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin' AND profiles.status = 'active')
         )
    )
  );

-- table_sessions policies
DROP POLICY IF EXISTS "Staff can view table sessions" ON public.table_sessions;
CREATE POLICY "Staff can view table sessions"
  ON public.table_sessions FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.businesses b
       WHERE b.id = table_sessions.business_id
         AND (
           public.is_entity_member(b.organizer_id, ARRAY['owner','admin','manager','editor','finance','viewer'])
           OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin' AND profiles.status = 'active')
         )
    )
  );

DROP POLICY IF EXISTS "Staff can update table sessions" ON public.table_sessions;
CREATE POLICY "Staff can update table sessions"
  ON public.table_sessions FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.businesses b
       WHERE b.id = table_sessions.business_id
         AND (
           public.is_entity_member(b.organizer_id, ARRAY['owner','admin','manager'])
           OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin' AND profiles.status = 'active')
         )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.businesses b
       WHERE b.id = table_sessions.business_id
         AND (
           public.is_entity_member(b.organizer_id, ARRAY['owner','admin','manager'])
           OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin' AND profiles.status = 'active')
         )
    )
  );

COMMIT;

NOTIFY pgrst, 'reload schema';
