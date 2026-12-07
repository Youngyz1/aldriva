-- Rollback for migration_314_bachs_claim_job_by_id.sql.
-- Removes the single-job claim function. The cron route, the job table, and
-- claim_bachs_donation_processing_jobs are untouched.

BEGIN;

DROP FUNCTION IF EXISTS public.claim_bachs_donation_processing_job(uuid);

NOTIFY pgrst, 'reload schema';

COMMIT;
