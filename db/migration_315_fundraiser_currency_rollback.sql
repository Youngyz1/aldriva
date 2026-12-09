-- Rollback for migration_315_fundraiser_currency.sql.
-- Refuses to erase non-USD fundraiser/job data; it never rewrites donations.

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.fundraisers WHERE currency <> 'USD')
     OR EXISTS (
       SELECT 1 FROM public.bachs_donation_processing_jobs WHERE currency <> 'USD'
     )
  THEN
    RAISE EXCEPTION
      'Cannot roll back fundraiser currency while non-USD fundraiser or Bachs job rows exist';
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_fundraiser_currency_change_after_donation
  ON public.fundraisers;
DROP FUNCTION IF EXISTS public.prevent_fundraiser_currency_change_after_donation();

ALTER TABLE public.bachs_donation_processing_jobs
  DROP CONSTRAINT IF EXISTS bachs_donation_processing_jobs_currency_check;
ALTER TABLE public.bachs_donation_processing_jobs
  ADD CONSTRAINT bachs_donation_processing_jobs_currency_check
  CHECK (currency = 'USD');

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

REVOKE ALL ON FUNCTION public.enqueue_bachs_donation_processing_job(
  text, text, text, uuid, text, numeric, numeric, numeric, text, text, text, uuid, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_bachs_donation_processing_job(
  text, text, text, uuid, text, numeric, numeric, numeric, text, text, text, uuid, text
) TO service_role;

ALTER TABLE public.fundraisers
  DROP CONSTRAINT IF EXISTS fundraisers_currency_format_check;
ALTER TABLE public.fundraisers
  DROP COLUMN IF EXISTS currency;

NOTIFY pgrst, 'reload schema';

COMMIT;
