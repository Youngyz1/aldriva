-- Requester-owned preview media and payment-ready promotion states.
-- Accepting requests publishes immediately while payment is disabled.

BEGIN;

ALTER TABLE public.homepage_hero_requests
  DROP CONSTRAINT IF EXISTS homepage_hero_requests_status_check,
  DROP CONSTRAINT IF EXISTS homepage_hero_requests_decision_fields_check;

UPDATE public.homepage_hero_requests
SET status = 'published'
WHERE status = 'approved';

ALTER TABLE public.homepage_hero_requests
  ADD COLUMN request_title_en text,
  ADD COLUMN request_title_fr text,
  ADD COLUMN request_image_key text,
  ADD CONSTRAINT homepage_hero_requests_status_check
    CHECK (status IN ('pending', 'accepted', 'published', 'declined')),
  ADD CONSTRAINT homepage_hero_requests_requester_media_check
    CHECK (
      request_image_key IS NULL OR request_title_en IS NOT NULL
    ),
  ADD CONSTRAINT homepage_hero_requests_requester_title_check
    CHECK (
      (request_title_en IS NULL OR (length(btrim(request_title_en)) BETWEEN 1 AND 180))
      AND (request_title_fr IS NULL OR length(btrim(request_title_fr)) <= 180)
    ),
  ADD CONSTRAINT homepage_hero_requests_requester_image_key_check
    CHECK (
      request_image_key IS NULL OR request_image_key ~ (
        '^(homepage-hero-requests/' || user_id::text || '/[A-Za-z0-9._-]+|cms/' ||
        user_id::text || '/(homepage-hero-requests/)?[0-9a-f-]+\.webp)$'
      )
    ),
  ADD CONSTRAINT homepage_hero_requests_decision_fields_check
    CHECK (
      (status = 'pending' AND slot IS NULL AND decided_at IS NULL AND decided_by IS NULL AND admin_note IS NULL)
      OR (status = 'accepted' AND decided_at IS NOT NULL)
      OR (status = 'published' AND slot IS NOT NULL AND decided_at IS NOT NULL)
      OR (status = 'declined' AND slot IS NULL AND decided_at IS NOT NULL)
    );

CREATE OR REPLACE FUNCTION public.enforce_homepage_hero_request_pending_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  pending_count integer;
BEGIN
  IF NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 311));
  SELECT count(*)::integer INTO pending_count
  FROM public.homepage_hero_requests
  WHERE user_id = NEW.user_id
    AND status = 'pending'
    AND id IS DISTINCT FROM NEW.id;

  IF pending_count >= 5 THEN
    RAISE EXCEPTION 'homepage_hero_request_pending_limit'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_homepage_hero_request_pending_limit() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_homepage_hero_request_pending_limit
  BEFORE INSERT OR UPDATE ON public.homepage_hero_requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_homepage_hero_request_pending_limit();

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
    AND request_title_en IS NULL
    AND request_title_fr IS NULL
    AND request_image_key IS NULL
  );

COMMENT ON COLUMN public.homepage_hero_requests.request_image_key IS
  'Server-processed CMS media key submitted with this request; retained after publish and removed on decline/delete.';

COMMIT;
