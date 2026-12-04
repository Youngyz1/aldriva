-- migration_297_homepage_hero_cards.sql
-- Draft only: do not apply until reviewed by the project owner.
--
-- This intentionally does not reuse homepage_promotions. The latter's
-- columns are id, entity_type, entity_slug, creative_url, media_type, cta_label,
-- position, priority, is_visible, status, starts_at, ends_at, created_by,
-- approved_by, created_at, updated_at. This hero needs fixed slots (1..10),
-- a media/event/fundraiser/business kind, optional record_id, bilingual title
-- and alt text, poster/video URLs, a direct link, and an active toggle. The
-- existing shared updated_at trigger is public.staff_touch_updated_at()
-- (introduced by migration 231), so this migration depends on it being present.

BEGIN;

CREATE TABLE IF NOT EXISTS public.homepage_hero_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slot SMALLINT NOT NULL UNIQUE CHECK (slot BETWEEN 1 AND 10),
  kind TEXT NOT NULL CHECK (kind IN ('media', 'event', 'fundraiser', 'business')),
  record_id UUID,
  title_en TEXT NOT NULL CHECK (char_length(trim(title_en)) BETWEEN 1 AND 180),
  title_fr TEXT NOT NULL CHECK (char_length(trim(title_fr)) BETWEEN 1 AND 180),
  alt_text_en TEXT NOT NULL CHECK (char_length(trim(alt_text_en)) BETWEEN 1 AND 240),
  alt_text_fr TEXT NOT NULL CHECK (char_length(trim(alt_text_fr)) BETWEEN 1 AND 240),
  poster_url TEXT NOT NULL CHECK (char_length(trim(poster_url)) BETWEEN 1 AND 2048),
  video_url TEXT CHECK (video_url IS NULL OR char_length(trim(video_url)) BETWEEN 1 AND 2048),
  link_url TEXT NOT NULL CHECK (char_length(trim(link_url)) BETWEEN 1 AND 2048),
  is_active BOOLEAN NOT NULL DEFAULT false,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT homepage_hero_cards_record_kind_check CHECK (
    (kind = 'media' AND record_id IS NULL) OR
    (kind IN ('event', 'fundraiser', 'business') AND record_id IS NOT NULL)
  ),
  CONSTRAINT homepage_hero_cards_schedule_check CHECK (
    starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at
  ),
  CONSTRAINT homepage_hero_cards_poster_url_format_check CHECK (
    (poster_url ~ '^/([^/\\]|$)' OR poster_url ~ '^https://')
    AND poster_url !~ '[[:space:][:cntrl:]\\]'
  ),
  CONSTRAINT homepage_hero_cards_video_url_format_check CHECK (
    video_url IS NULL OR (
      (video_url ~ '^/([^/\\]|$)' OR video_url ~ '^https://')
      AND video_url !~ '[[:space:][:cntrl:]\\]'
    )
  ),
  CONSTRAINT homepage_hero_cards_link_url_format_check CHECK (
    (link_url ~ '^/([^/\\]|$)' OR link_url ~ '^https://')
    AND link_url !~ '[[:space:][:cntrl:]\\]'
  )
);

COMMENT ON TABLE public.homepage_hero_cards IS
  'Admin-managed homepage hero ring slots; separate from homepage_promotions.';

CREATE TRIGGER trg_homepage_hero_cards_updated_at
  BEFORE UPDATE ON public.homepage_hero_cards
  FOR EACH ROW EXECUTE FUNCTION public.staff_touch_updated_at();

ALTER TABLE public.homepage_hero_cards ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.homepage_hero_cards FROM anon, authenticated;
GRANT SELECT ON public.homepage_hero_cards TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.homepage_hero_cards TO authenticated;

DROP POLICY IF EXISTS "Public can view scheduled active homepage hero cards"
  ON public.homepage_hero_cards;
CREATE POLICY "Public can view scheduled active homepage hero cards"
  ON public.homepage_hero_cards FOR SELECT TO anon, authenticated
  USING (
    is_active = true
    AND (starts_at IS NULL OR starts_at <= now())
    AND (ends_at IS NULL OR ends_at > now())
  );

-- There is no SQL is_admin() helper in the repo. This follows the active-admin
-- profile predicate used by migration 134's "Admins can manage all promotions",
-- and also matches the deleted-profile exclusion in lib/auth.ts:isAdmin().
DROP POLICY IF EXISTS "Active admins can manage homepage hero cards"
  ON public.homepage_hero_cards;
CREATE POLICY "Active admins can manage homepage hero cards"
  ON public.homepage_hero_cards FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin' AND p.status = 'active'
        AND p.deleted_at IS NULL
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin' AND p.status = 'active'
        AND p.deleted_at IS NULL
    )
  );

COMMIT;
