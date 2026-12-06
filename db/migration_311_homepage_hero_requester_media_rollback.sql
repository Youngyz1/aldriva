-- Before running this rollback, remove requester-owned images for rows that
-- are not referenced by a homepage card using the app's request cleanup path.
-- SQL cannot delete objects from the configured Supabase/R2 storage driver.

BEGIN;

DROP TRIGGER IF EXISTS trg_homepage_hero_request_pending_limit ON public.homepage_hero_requests;
DROP FUNCTION IF EXISTS public.enforce_homepage_hero_request_pending_limit();

ALTER TABLE public.homepage_hero_requests
  DROP CONSTRAINT IF EXISTS homepage_hero_requests_decision_fields_check,
  DROP CONSTRAINT IF EXISTS homepage_hero_requests_status_check;

UPDATE public.homepage_hero_requests
SET status = 'pending', slot = NULL, admin_note = NULL, decided_at = NULL, decided_by = NULL
WHERE status = 'accepted';

UPDATE public.homepage_hero_requests
SET status = 'approved'
WHERE status = 'published';

ALTER TABLE public.homepage_hero_requests
  ADD CONSTRAINT homepage_hero_requests_status_check
    CHECK (status IN ('pending', 'approved', 'declined')),
  ADD CONSTRAINT homepage_hero_requests_decision_fields_check
    CHECK (
      (status = 'pending' AND slot IS NULL AND decided_at IS NULL AND decided_by IS NULL AND admin_note IS NULL)
      OR (status = 'approved' AND slot IS NOT NULL AND decided_at IS NOT NULL)
      OR (status = 'declined' AND slot IS NULL AND decided_at IS NOT NULL)
    );

DROP POLICY IF EXISTS "Users can submit their own pending homepage hero requests"
  ON public.homepage_hero_requests;
CREATE POLICY "Users can submit their own pending homepage hero requests"
  ON public.homepage_hero_requests FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND status = 'pending'
    AND slot IS NULL
    AND admin_note IS NULL
    AND decided_at IS NULL
    AND decided_by IS NULL
  );

ALTER TABLE public.homepage_hero_requests
  DROP COLUMN request_title_en,
  DROP COLUMN request_title_fr,
  DROP COLUMN request_image_key;

COMMIT;
