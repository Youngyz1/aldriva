-- migration_328_newsletter.sql
-- Platform newsletter: double opt-in subscribers and an idempotent send log.
--
-- Access model: both tables are service-role only. RLS is enabled with NO
-- policies and anon/authenticated privileges are revoked. Every read and write
-- goes through server-side code using the service role client.
--
-- DO NOT apply automatically. This migration has not been run.

BEGIN;

CREATE TABLE IF NOT EXISTS public.newsletter_subscribers (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email                    text NOT NULL,
  language                 text NOT NULL DEFAULT 'en'
                             CHECK (language IN ('en', 'fr')),
  -- pending = confirmation email sent, not on any list yet.
  -- confirmed = double opt-in completed; the only state broadcast to.
  -- unsubscribed = opted out; never broadcast to.
  status                   text NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'confirmed', 'unsubscribed')),
  source                   text NOT NULL DEFAULT 'footer'
                             CHECK (source IN ('footer', 'articles')),
  -- When the person confirmed by email. NULL until status = 'confirmed'.
  consent_at               timestamptz,
  -- SHA-256 hex of the single-use confirmation token. The token itself is
  -- only ever in the email; the database never holds it.
  confirmation_token_hash  text,
  confirmation_sent_at     timestamptz,
  -- SHA-256 hex of the single-use unsubscribe token used in the email footer.
  unsubscribe_token_hash   text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT newsletter_subscribers_email_length_check
    CHECK (char_length(btrim(email)) BETWEEN 3 AND 320),
  CONSTRAINT newsletter_subscribers_email_shape_check
    CHECK (btrim(email) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  -- A confirmed row must record when consent was given.
  CONSTRAINT newsletter_subscribers_confirmed_consent_check
    CHECK (status <> 'confirmed' OR consent_at IS NOT NULL)
);

-- One row per address, case-insensitive.
CREATE UNIQUE INDEX IF NOT EXISTS newsletter_subscribers_email_unique
  ON public.newsletter_subscribers (lower(btrim(email)));

CREATE INDEX IF NOT EXISTS newsletter_subscribers_status_language_idx
  ON public.newsletter_subscribers (status, language);

CREATE OR REPLACE FUNCTION public.newsletter_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_newsletter_subscribers_updated_at
  ON public.newsletter_subscribers;
CREATE TRIGGER trg_newsletter_subscribers_updated_at
  BEFORE UPDATE ON public.newsletter_subscribers
  FOR EACH ROW EXECUTE FUNCTION public.newsletter_touch_updated_at();

-- Idempotency record for composed newsletters. content_hash is the SHA-256 of
-- the normalized EN/FR subjects and bodies, so the same newsletter cannot be
-- created twice. sent_languages records which language broadcasts already
-- went out, so a partial failure can never re-send a completed language.
CREATE TABLE IF NOT EXISTS public.newsletter_sends (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_hash     text NOT NULL UNIQUE,
  subject_en       text NOT NULL,
  subject_fr       text NOT NULL,
  body_en          text NOT NULL,
  body_fr          text NOT NULL,
  status           text NOT NULL DEFAULT 'sending'
                     CHECK (status IN ('sending', 'sent', 'partial', 'failed')),
  sent_languages   text[] NOT NULL DEFAULT '{}'
                     CHECK (sent_languages <@ ARRAY['en', 'fr']::text[]),
  recipient_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  broadcast_ids    jsonb NOT NULL DEFAULT '{}'::jsonb,
  error            text,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz
);

ALTER TABLE public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.newsletter_sends ENABLE ROW LEVEL SECURITY;

-- No policies on purpose: service role bypasses RLS, nobody else may touch it.
REVOKE ALL ON TABLE public.newsletter_subscribers FROM anon, authenticated;
REVOKE ALL ON TABLE public.newsletter_sends FROM anon, authenticated;
GRANT ALL ON TABLE public.newsletter_subscribers TO service_role;
GRANT ALL ON TABLE public.newsletter_sends TO service_role;

COMMENT ON TABLE public.newsletter_subscribers IS
  'Double opt-in platform newsletter subscribers. Service-role only; RLS enabled with no policies.';
COMMENT ON TABLE public.newsletter_sends IS
  'Newsletter send log. content_hash is unique so the same newsletter cannot send twice.';

NOTIFY pgrst, 'reload schema';

COMMIT;
