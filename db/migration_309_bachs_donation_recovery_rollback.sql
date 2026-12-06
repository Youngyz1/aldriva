-- Fail closed: do not remove unresolved payments or deduplication state.

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.bachs_donation_processing_jobs
    WHERE status <> 'completed'
  ) THEN
    RAISE EXCEPTION
      'migration 309 rollback blocked: pending or review-required Bachs payment jobs exist';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.notifications WHERE dedupe_key IS NOT NULL
  ) THEN
    RAISE EXCEPTION
      'migration 309 rollback blocked: notification dedupe keys are in use';
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.claim_bachs_donation_processing_jobs(integer);
DROP FUNCTION IF EXISTS public.record_bachs_donation_from_processing_job(uuid);
DROP FUNCTION IF EXISTS public.enqueue_bachs_donation_processing_job(
  text, text, text, uuid, text, numeric, numeric, numeric, text, text, text, uuid, text
);

DROP TABLE public.bachs_donation_processing_jobs;
DROP INDEX IF EXISTS public.notifications_dedupe_key_key;
ALTER TABLE public.notifications DROP COLUMN dedupe_key;

NOTIFY pgrst, 'reload schema';

COMMIT;
