-- Staging first. Safe to run twice. One transaction: all or nothing.
--
-- Migration 318: rental pay-at-pickup choice (business opt-in)
--
-- Adds businesses.rental_allow_pay_at_pickup (boolean, default false).
-- Replaces public.create_rental_booking with the same 24 parameters plus a
-- new LAST parameter p_payment_choice text DEFAULT NULL.
-- Only change in logic: when source is 'online', choice is 'pickup', the
-- business allows it, and the policy is an online policy, force offline
-- (v_pay_policy := 'offline', v_adv_pct := NULL). Any other choice value
-- (null, 'online', anything else) changes nothing.

BEGIN;

-- 1. COLUMN ------------------------------------------------------------------
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS rental_allow_pay_at_pickup boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.businesses.rental_allow_pay_at_pickup IS
  'When true, public online bookings may choose "pay at pickup" even if the rental payment policy is an online policy. Default false.';

-- 2. FUNCTION (drop old 24-param signature, create new 25-param signature) ---
DROP FUNCTION IF EXISTS public.create_rental_booking(
  uuid, uuid, uuid, timestamptz, timestamptz, text, text, numeric, numeric,
  uuid, text, uuid, uuid, text, text, text, date, numeric, text, numeric, text, timestamptz, text, text
);

CREATE FUNCTION public.create_rental_booking(
  p_organizer_id            uuid,
  p_business_id             uuid,
  p_category_id             uuid,
  p_starts_at               timestamptz,
  p_ends_at                 timestamptz,
  p_customer_name           text,
  p_customer_email          text,
  p_snapshot_daily_rate     numeric,
  p_rental_amount           numeric,
  p_vehicle_id              uuid DEFAULT NULL,
  p_source                  text DEFAULT 'office',
  p_pickup_branch_id        uuid DEFAULT NULL,
  p_return_branch_id        uuid DEFAULT NULL,
  p_customer_phone          text DEFAULT NULL,
  p_driver_license_number   text DEFAULT NULL,
  p_driver_license_country  text DEFAULT NULL,
  p_driver_dob              date DEFAULT NULL,
  p_snapshot_weekly_rate    numeric DEFAULT NULL,
  p_snapshot_currency       text DEFAULT 'USD',
  p_deposit_required_amount numeric DEFAULT 0.00,
  p_notes                   text DEFAULT NULL,
  p_expires_at              timestamptz DEFAULT NULL,
  p_booking_number          text DEFAULT NULL,
  p_customer_locale         text DEFAULT 'en',
  p_payment_choice          text DEFAULT NULL
)
RETURNS public.rental_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_open_cap           constant integer := 5;   -- max open unpaid online bookings per business + email
  v_open_count         integer;
  v_email_norm         text;
  v_requested_period   tstzrange;
  v_available_capacity integer;
  v_booking_number     text;
  v_new_booking        public.rental_bookings;
  v_conf_mode          text;
  v_pay_policy         text;
  v_adv_pct            numeric;
  v_allow_pickup       boolean;
  v_initial_status     text := 'pending';
  v_amount_due_online  numeric(12,2) := 0.00;
  v_expires_at         timestamptz := p_expires_at;
BEGIN
  IF p_ends_at <= p_starts_at THEN
    RAISE EXCEPTION 'ends_at must be strictly after starts_at' USING ERRCODE = '22000';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.businesses bz
     WHERE bz.id = p_business_id AND bz.organizer_id = p_organizer_id
  ) THEN
    RAISE EXCEPTION 'TENANT_MISMATCH: business % does not belong to organizer %', p_business_id, p_organizer_id
      USING ERRCODE = 'RB004';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.vehicle_categories vc
     WHERE vc.id = p_category_id AND vc.business_id = p_business_id AND vc.organizer_id = p_organizer_id
  ) THEN
    RAISE EXCEPTION 'CATEGORY_MISMATCH: category % does not belong to business/organizer', p_category_id
      USING ERRCODE = 'RB005';
  END IF;

  IF p_vehicle_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.vehicles v
       WHERE v.id = p_vehicle_id
         AND v.category_id = p_category_id
         AND v.business_id = p_business_id
         AND v.organizer_id = p_organizer_id
         AND v.is_active = true
         AND v.status NOT IN ('out_of_service', 'maintenance')
    ) THEN
      RAISE EXCEPTION 'VEHICLE_INVALID: vehicle % does not belong to category/business or is inactive/out_of_service/maintenance', p_vehicle_id
        USING ERRCODE = 'RB006';
    END IF;
  END IF;

  v_requested_period := tstzrange(p_starts_at, p_ends_at, '[)');

  -- Lock order: category -> vehicle -> (abuse key) -> rows
  PERFORM pg_advisory_xact_lock(hashtext('rental_category_' || p_category_id::text));
  IF p_vehicle_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('rental_vehicle_' || p_vehicle_id::text));
  END IF;

  -- Write-time expiry for this category (single implementation)
  PERFORM 1 FROM public.expire_rental_bookings(p_category_id);

  -- Abuse cap: open pending / awaiting_payment, and confirmed-but-unpaid future bookings
  IF p_source IS DISTINCT FROM 'office' THEN
    v_email_norm := lower(trim(p_customer_email));
    PERFORM pg_advisory_xact_lock(hashtext('rental_abuse_' || p_business_id::text || '_' || v_email_norm));

    SELECT count(*) INTO v_open_count
      FROM public.rental_bookings rb
     WHERE rb.business_id = p_business_id
       AND lower(rb.customer_email) = v_email_norm
       AND COALESCE(rb.source, '') <> 'office'
       AND (
            rb.status IN ('pending', 'awaiting_payment')
         OR (rb.status = 'confirmed' AND rb.payment_status = 'unpaid' AND rb.ends_at > now())
       );

    IF v_open_count >= v_open_cap THEN
      RAISE EXCEPTION 'TOO_MANY_OPEN_BOOKINGS: % open unpaid bookings for this customer (limit %)', v_open_count, v_open_cap
        USING ERRCODE = 'RB020';
    END IF;
  END IF;

  IF p_vehicle_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.rental_blocks b
       WHERE b.vehicle_id = p_vehicle_id AND b.block_period && v_requested_period
    ) THEN
      RAISE EXCEPTION 'VEHICLE_MAINTENANCE_BLOCKED: vehicle % has a maintenance block during requested period', p_vehicle_id
        USING ERRCODE = 'RB002';
    END IF;
  END IF;

  WITH eligible_vehicles AS (
    SELECT v.id
      FROM public.vehicles v
     WHERE v.category_id = p_category_id
       AND v.business_id = p_business_id
       AND v.is_active = true
       AND v.status NOT IN ('out_of_service', 'maintenance')
       AND NOT EXISTS (
         SELECT 1 FROM public.rental_blocks b
          WHERE b.vehicle_id = v.id AND b.block_period && v_requested_period
       )
  ),
  conflicting_assigned AS (
    SELECT count(DISTINCT rb.vehicle_id) AS cnt
      FROM public.rental_bookings rb
     WHERE rb.vehicle_id IN (SELECT id FROM eligible_vehicles)
       AND rb.booking_period && v_requested_period
       AND rb.status IN ('pending', 'awaiting_payment', 'confirmed', 'active')
  ),
  conflicting_unassigned AS (
    SELECT count(*) AS cnt
      FROM public.rental_bookings rb
     WHERE rb.category_id = p_category_id
       AND rb.business_id = p_business_id
       AND rb.vehicle_id IS NULL
       AND rb.booking_period && v_requested_period
       AND rb.status IN ('pending', 'awaiting_payment', 'confirmed', 'active')
  )
  SELECT
    (SELECT count(*) FROM eligible_vehicles) -
    (SELECT cnt FROM conflicting_assigned) -
    (SELECT cnt FROM conflicting_unassigned)
  INTO v_available_capacity;

  IF v_available_capacity <= 0 THEN
    RAISE EXCEPTION 'CATEGORY_CAPACITY_EXCEEDED: No available capacity in this category for requested period'
      USING ERRCODE = 'RB001';
  END IF;

  -- Snapshot settings at creation (what the customer saw) and decide initial status
  SELECT bz.rental_confirmation_mode, bz.rental_payment_policy, bz.rental_advance_pct,
         bz.rental_allow_pay_at_pickup
    INTO v_conf_mode, v_pay_policy, v_adv_pct, v_allow_pickup
    FROM public.businesses bz
   WHERE bz.id = p_business_id;

  v_conf_mode    := COALESCE(v_conf_mode, 'instant');
  v_pay_policy   := COALESCE(v_pay_policy, 'offline');
  v_allow_pickup := COALESCE(v_allow_pickup, false);

  IF p_source = 'online' AND p_payment_choice = 'pickup' AND v_allow_pickup AND v_pay_policy IN ('full_online', 'advance_online') THEN
    v_pay_policy := 'offline';
    v_adv_pct    := NULL;
  END IF;

  IF p_source = 'office' THEN
    -- Office bookings are never forced into pending or online payment
    v_initial_status    := 'confirmed';
    v_conf_mode         := 'instant';
    v_pay_policy        := 'offline';
    v_adv_pct           := NULL;
    v_amount_due_online := 0.00;
    v_expires_at        := NULL;
  ELSIF v_conf_mode = 'instant' AND v_pay_policy = 'offline' THEN
    v_initial_status    := 'confirmed';
    v_amount_due_online := 0.00;
    v_expires_at        := NULL;
  ELSE
    v_initial_status := 'pending';
    IF v_pay_policy = 'full_online' THEN
      v_amount_due_online := p_rental_amount;
    ELSIF v_pay_policy = 'advance_online' AND v_adv_pct IS NOT NULL THEN
      v_amount_due_online := ROUND(p_rental_amount * v_adv_pct / 100.0, 2);
    ELSE
      v_amount_due_online := 0.00;
    END IF;

    IF v_expires_at IS NULL THEN
      IF v_conf_mode = 'instant' THEN
        v_expires_at := now() + interval '35 minutes';
      ELSE
        v_expires_at := now() + interval '24 hours';
      END IF;
    END IF;
  END IF;

  IF p_booking_number IS NOT NULL AND p_booking_number <> '' THEN
    v_booking_number := p_booking_number;
  ELSE
    v_booking_number := 'RBK-' || to_char(now() AT TIME ZONE 'UTC', 'YYMMDD') || '-'
                        || lpad(nextval('public.rental_booking_number_seq')::text, 4, '0');
  END IF;

  INSERT INTO public.rental_bookings (
    organizer_id, business_id, category_id, vehicle_id, source, booking_number,
    starts_at, ends_at, expires_at, pickup_branch_id, return_branch_id,
    customer_name, customer_email, customer_phone, customer_locale,
    driver_license_number, driver_license_country, driver_dob,
    status, payment_status, rental_amount, snapshot_daily_rate, snapshot_weekly_rate,
    snapshot_currency, snapshot_confirmation_mode, snapshot_payment_policy,
    snapshot_advance_pct, amount_due_online,
    deposit_required_amount, notes, created_at, updated_at
  ) VALUES (
    p_organizer_id, p_business_id, p_category_id, p_vehicle_id, p_source, v_booking_number,
    p_starts_at, p_ends_at, v_expires_at, p_pickup_branch_id, p_return_branch_id,
    p_customer_name, p_customer_email, p_customer_phone, COALESCE(p_customer_locale, 'en'),
    p_driver_license_number, p_driver_license_country, p_driver_dob,
    v_initial_status, 'unpaid', p_rental_amount, p_snapshot_daily_rate, p_snapshot_weekly_rate,
    p_snapshot_currency, v_conf_mode, v_pay_policy,
    v_adv_pct, v_amount_due_online,
    p_deposit_required_amount, p_notes, now(), now()
  )
  RETURNING * INTO v_new_booking;

  RETURN v_new_booking;
END;
$$;

REVOKE ALL ON FUNCTION public.create_rental_booking(
  uuid, uuid, uuid, timestamptz, timestamptz, text, text, numeric, numeric,
  uuid, text, uuid, uuid, text, text, text, date, numeric, text, numeric, text, timestamptz, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_rental_booking(
  uuid, uuid, uuid, timestamptz, timestamptz, text, text, numeric, numeric,
  uuid, text, uuid, uuid, text, text, text, date, numeric, text, numeric, text, timestamptz, text, text, text
) TO service_role;

COMMIT;
