-- Bachs-only provider recording and durable donation post-processing.
-- This migration is authored for manual review; it has not been applied.

BEGIN;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS dedupe_key text;

CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_key_key
  ON public.notifications (dedupe_key);

CREATE TABLE public.bachs_donation_processing_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL UNIQUE,
  checkout_id text NOT NULL UNIQUE,
  reference text NOT NULL,
  fundraiser_id uuid NOT NULL,
  fundraiser_slug text NOT NULL,
  donation_amount numeric(12, 2) NOT NULL CHECK (donation_amount >= 1),
  tip_amount numeric(12, 2) NOT NULL CHECK (tip_amount >= 0),
  total_amount numeric(12, 2) NOT NULL,
  currency text NOT NULL CHECK (currency = 'USD'),
  donor_name text NOT NULL,
  donor_email text,
  donor_user_id uuid,
  message text,
  donation_id uuid UNIQUE REFERENCES public.donations(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'needs_review')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lock_token uuid,
  locked_until timestamptz,
  raised_recalculated_at timestamptz,
  comment_saved_at timestamptz,
  receipt_processed_at timestamptz,
  certificate_processed_at timestamptz,
  organizer_notified_at timestamptz,
  receipt_email_started_at timestamptz,
  certificate_email_started_at timestamptz,
  organizer_email_started_at timestamptz,
  receipt_email_payload jsonb,
  certificate_email_payload jsonb,
  organizer_email_payload jsonb,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT bachs_donation_jobs_total_check
    CHECK (total_amount = donation_amount + tip_amount)
);

COMMENT ON TABLE public.bachs_donation_processing_jobs IS
  'Durable Bachs payment snapshot and retry state. fundraiser_id intentionally has no FK so a verified payment survives fundraiser deletion for reconciliation.';

CREATE INDEX bachs_donation_jobs_due_idx
  ON public.bachs_donation_processing_jobs (next_attempt_at, created_at)
  WHERE status = 'pending';

ALTER TABLE public.bachs_donation_processing_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bachs_donation_processing_jobs
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bachs_donation_processing_jobs
  TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_bachs_donation_processing_job(
  p_event_id text,
  p_checkout_id text,
  p_reference text,
  p_fundraiser_id uuid,
  p_fundraiser_slug text,
  p_donation_amount numeric,
  p_tip_amount numeric,
  p_total_amount numeric,
  p_currency text,
  p_donor_name text,
  p_donor_email text,
  p_donor_user_id uuid,
  p_message text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.bachs_donation_processing_jobs%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'enqueue_bachs_donation_processing_job: service_role required';
  END IF;

  IF p_event_id IS NULL OR length(p_event_id) NOT BETWEEN 1 AND 255
    OR p_checkout_id IS NULL OR length(p_checkout_id) NOT BETWEEN 1 AND 255
    OR p_reference IS NULL OR length(p_reference) NOT BETWEEN 1 AND 255
    OR p_fundraiser_id IS NULL
    OR p_fundraiser_slug IS NULL OR length(p_fundraiser_slug) NOT BETWEEN 1 AND 255
    OR p_donation_amount IS NULL OR p_donation_amount < 1
    OR p_tip_amount IS NULL OR p_tip_amount < 0
    OR p_total_amount IS NULL OR p_total_amount <> p_donation_amount + p_tip_amount
    OR upper(COALESCE(p_currency, '')) <> 'USD'
    OR p_donor_name IS NULL OR length(p_donor_name) NOT BETWEEN 1 AND 255
    OR (p_donor_email IS NOT NULL AND length(p_donor_email) > 254)
    OR (p_message IS NOT NULL AND length(p_message) > 1000)
  THEN
    RAISE EXCEPTION 'enqueue_bachs_donation_processing_job: invalid verified payment snapshot';
  END IF;

  INSERT INTO public.bachs_donation_processing_jobs (
    event_id, checkout_id, reference, fundraiser_id, fundraiser_slug,
    donation_amount, tip_amount, total_amount, currency, donor_name,
    donor_email, donor_user_id, message
  ) VALUES (
    p_event_id, p_checkout_id, p_reference, p_fundraiser_id, p_fundraiser_slug,
    p_donation_amount, p_tip_amount, p_total_amount, 'USD', p_donor_name,
    p_donor_email, p_donor_user_id, p_message
  )
  ON CONFLICT DO NOTHING;

  SELECT * INTO v_job
  FROM public.bachs_donation_processing_jobs
  WHERE checkout_id = p_checkout_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'enqueue_bachs_donation_processing_job: event id already belongs to another checkout';
  END IF;

  IF v_job.reference IS DISTINCT FROM p_reference
    OR v_job.fundraiser_id IS DISTINCT FROM p_fundraiser_id
    OR v_job.fundraiser_slug IS DISTINCT FROM p_fundraiser_slug
    OR v_job.donation_amount IS DISTINCT FROM p_donation_amount
    OR v_job.tip_amount IS DISTINCT FROM p_tip_amount
    OR v_job.total_amount IS DISTINCT FROM p_total_amount
    OR v_job.currency IS DISTINCT FROM upper(p_currency)
    OR v_job.donor_name IS DISTINCT FROM p_donor_name
    OR v_job.donor_email IS DISTINCT FROM p_donor_email
    OR v_job.donor_user_id IS DISTINCT FROM p_donor_user_id
    OR v_job.message IS DISTINCT FROM p_message
  THEN
    RAISE EXCEPTION 'enqueue_bachs_donation_processing_job: checkout snapshot mismatch';
  END IF;

  RETURN v_job.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_bachs_donation_from_processing_job(
  p_job_id uuid
) RETURNS TABLE (
  donation_id uuid,
  donor_user_id uuid,
  is_new boolean,
  fundraiser_found boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.bachs_donation_processing_jobs%ROWTYPE;
  v_donation_id uuid;
  v_donor_user_id uuid;
  v_is_new boolean;
  v_fundraiser_organizer_id uuid;
  v_fundraiser_user_id uuid;
  v_recipient_id uuid;
  v_existing public.donations%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'record_bachs_donation_from_processing_job: service_role required';
  END IF;

  SELECT * INTO v_job
  FROM public.bachs_donation_processing_jobs
  WHERE id = p_job_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'record_bachs_donation_from_processing_job: job not found';
  END IF;

  IF v_job.donation_id IS NOT NULL THEN
    SELECT d.user_id INTO v_donor_user_id
    FROM public.donations AS d
    WHERE d.id = v_job.donation_id;
    RETURN QUERY SELECT v_job.donation_id, v_donor_user_id, false, true;
    RETURN;
  END IF;

  -- Do not require the fundraiser to remain published or undeleted: payment
  -- started against a real fundraiser and success is now authoritative.
  -- The lock prevents a concurrent hard delete until this transaction ends.
  SELECT f.organizer_id, f.user_id
  INTO v_fundraiser_organizer_id, v_fundraiser_user_id
  FROM public.fundraisers AS f
  WHERE f.id = v_job.fundraiser_id
  FOR KEY SHARE;

  IF NOT FOUND THEN
    UPDATE public.bachs_donation_processing_jobs
    SET last_error = 'fundraiser_not_found',
        next_attempt_at = now() + interval '1 hour',
        updated_at = now()
    WHERE id = v_job.id;
    RETURN QUERY SELECT NULL::uuid, NULL::uuid, false, false;
    RETURN;
  END IF;

  INSERT INTO public.donations (
    fundraiser_id, donor_name, donor_email, user_id, message, amount,
    currency, status, payment_intent_id, payment_method
  ) VALUES (
    v_job.fundraiser_id, v_job.donor_name, v_job.donor_email,
    v_job.donor_user_id, v_job.message, v_job.total_amount,
    v_job.currency, 'completed', v_job.checkout_id, 'bachs'
  )
  ON CONFLICT (payment_intent_id) DO NOTHING
  RETURNING id, donations.user_id
  INTO v_donation_id, v_donor_user_id;

  v_is_new := FOUND;

  IF NOT v_is_new THEN
    -- A previous Bachs attempt may have inserted the donation but failed
    -- before tagging payment_method. Accept only a value that matches this
    -- queued snapshot, then repair legacy Stripe-default attribution in this
    -- same transaction. Never overwrite a colliding reference or donor row.
    SELECT * INTO v_existing
    FROM public.donations AS d
    WHERE d.payment_intent_id = v_job.checkout_id
    FOR UPDATE;

    IF NOT FOUND
      OR v_existing.fundraiser_id IS DISTINCT FROM v_job.fundraiser_id
      OR v_existing.donor_name IS DISTINCT FROM v_job.donor_name
      OR v_existing.donor_email IS DISTINCT FROM v_job.donor_email
      OR v_existing.user_id IS DISTINCT FROM v_job.donor_user_id
      OR v_existing.message IS DISTINCT FROM v_job.message
      OR v_existing.amount IS DISTINCT FROM v_job.total_amount
      OR upper(COALESCE(v_existing.currency, '')) IS DISTINCT FROM v_job.currency
      OR v_existing.status IS DISTINCT FROM 'completed'
      OR (
        v_existing.payment_method IS DISTINCT FROM 'bachs'
        AND v_existing.payment_method IS DISTINCT FROM 'stripe'
      )
    THEN
      RAISE EXCEPTION 'record_bachs_donation_from_processing_job: conflicting provider reference';
    END IF;

    UPDATE public.donations
    SET payment_method = 'bachs'
    WHERE id = v_existing.id;

    v_donation_id := v_existing.id;
    v_donor_user_id := v_existing.user_id;
  END IF;

  IF v_is_new THEN
    IF v_fundraiser_organizer_id IS NOT NULL THEN
      v_recipient_id := public.resolve_recipient(
        'organizer', NULL, v_fundraiser_organizer_id, NULL
      );
    ELSIF v_fundraiser_user_id IS NOT NULL THEN
      v_recipient_id := public.resolve_recipient(
        'user', v_fundraiser_user_id, NULL, NULL
      );
    ELSE
      RAISE EXCEPTION
        'record_bachs_donation_from_processing_job: fundraiser has no beneficiary';
    END IF;

    INSERT INTO public.recipient_ledger_entries (
      recipient_id, entry_type, amount, currency, source_type, source_id, description
    ) VALUES (
      v_recipient_id, 'credit', v_job.total_amount, lower(v_job.currency),
      'donation', v_donation_id, 'Donation received'
    );
  END IF;

  UPDATE public.bachs_donation_processing_jobs
  SET donation_id = v_donation_id,
      last_error = NULL,
      next_attempt_at = now(),
      updated_at = now()
  WHERE id = v_job.id;

  RETURN QUERY SELECT v_donation_id, v_donor_user_id, v_is_new, true;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_bachs_donation_processing_jobs(
  p_limit integer DEFAULT 10
) RETURNS SETOF public.bachs_donation_processing_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'claim_bachs_donation_processing_jobs: service_role required';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT j.id
    FROM public.bachs_donation_processing_jobs AS j
    WHERE j.status = 'pending'
      AND j.next_attempt_at <= now()
      AND (j.locked_until IS NULL OR j.locked_until < now())
    ORDER BY j.next_attempt_at, j.created_at
    FOR UPDATE SKIP LOCKED
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 1), 20))
  )
  UPDATE public.bachs_donation_processing_jobs AS j
  SET lock_token = gen_random_uuid(),
      locked_until = now() + interval '10 minutes',
      attempt_count = j.attempt_count + 1,
      updated_at = now()
  FROM candidates
  WHERE j.id = candidates.id
  RETURNING j.*;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_bachs_donation_processing_job(
  text, text, text, uuid, text, numeric, numeric, numeric, text, text, text, uuid, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_bachs_donation_processing_job(
  text, text, text, uuid, text, numeric, numeric, numeric, text, text, text, uuid, text
) TO service_role;

REVOKE ALL ON FUNCTION public.record_bachs_donation_from_processing_job(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_bachs_donation_from_processing_job(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.claim_bachs_donation_processing_jobs(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_bachs_donation_processing_jobs(integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
