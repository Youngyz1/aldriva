-- migration_328_newsletter_rollback.sql
-- Rollback twin for migration_328_newsletter.sql.
-- Guarded with IF EXISTS so it is safe to run more than once.

BEGIN;

DROP TRIGGER IF EXISTS trg_newsletter_subscribers_updated_at
  ON public.newsletter_subscribers;
DROP TABLE IF EXISTS public.newsletter_sends;
DROP TABLE IF EXISTS public.newsletter_subscribers;
DROP FUNCTION IF EXISTS public.newsletter_touch_updated_at();

NOTIFY pgrst, 'reload schema';

COMMIT;
