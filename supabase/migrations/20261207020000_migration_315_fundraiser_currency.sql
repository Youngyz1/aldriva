-- Shared fundraiser currency foundation (Phase 1 of 2).
-- Draft only: the owner applies database migrations manually.

BEGIN;

ALTER TABLE public.fundraisers
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.fundraisers'::regclass
      AND conname = 'fundraisers_currency_format_check'
  ) THEN
    ALTER TABLE public.fundraisers
      ADD CONSTRAINT fundraisers_currency_format_check
      CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_fundraiser_currency_change_after_donation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.currency IS DISTINCT FROM OLD.currency
     AND (
       EXISTS (
         SELECT 1 FROM public.donations AS d WHERE d.fundraiser_id = OLD.id
       )
       OR EXISTS (
         SELECT 1 FROM public.bachs_donation_processing_jobs AS j
         WHERE j.fundraiser_id = OLD.id
       )
     )
  THEN
    RAISE EXCEPTION
      'Fundraiser currency cannot change after a donation or Bachs processing job exists'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_fundraiser_currency_change_after_donation()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_fundraiser_currency_change_after_donation
  ON public.fundraisers;
CREATE TRIGGER trg_prevent_fundraiser_currency_change_after_donation
  BEFORE UPDATE OF currency ON public.fundraisers
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_fundraiser_currency_change_after_donation();

-- migration_309 declared this inline CHECK without a name. PostgreSQL derives
-- bachs_donation_processing_jobs_currency_check from the table/column names.
ALTER TABLE public.bachs_donation_processing_jobs
  DROP CONSTRAINT IF EXISTS bachs_donation_processing_jobs_currency_check;
ALTER TABLE public.bachs_donation_processing_jobs
  ADD CONSTRAINT bachs_donation_processing_jobs_currency_check
  CHECK (currency ~ '^[A-Z]{3}$');

-- Keep migration_309's signature and grants. record_bachs_donation_from_...
-- already copies v_job.currency to donations.currency without a USD check.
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
    OR upper(COALESCE(p_currency, '')) !~ '^[A-Z]{3}$'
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
    p_donation_amount, p_tip_amount, p_total_amount, upper(p_currency), p_donor_name,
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

NOTIFY pgrst, 'reload schema';

COMMIT;
