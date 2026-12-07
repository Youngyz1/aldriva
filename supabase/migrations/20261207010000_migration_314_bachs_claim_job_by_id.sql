-- Claim exactly one Bachs donation processing job by id.
-- Used by the Bachs webhook so its own verified payment can be processed
-- inline after the 200 response, while the cron recovery route keeps using
-- claim_bachs_donation_processing_jobs. Both claim paths take the same
-- ten-minute lease with FOR UPDATE SKIP LOCKED, so a job can never be
-- processed twice concurrently.
-- This migration is authored for manual review; it has not been applied.

BEGIN;

CREATE OR REPLACE FUNCTION public.claim_bachs_donation_processing_job(
  p_job_id uuid
) RETURNS SETOF public.bachs_donation_processing_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'claim_bachs_donation_processing_job: service_role required';
  END IF;

  IF p_job_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT j.id
    FROM public.bachs_donation_processing_jobs AS j
    WHERE j.id = p_job_id
      AND j.status = 'pending'
      AND j.next_attempt_at <= now()
      AND (j.locked_until IS NULL OR j.locked_until < now())
    FOR UPDATE SKIP LOCKED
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

REVOKE ALL ON FUNCTION public.claim_bachs_donation_processing_job(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_bachs_donation_processing_job(uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
