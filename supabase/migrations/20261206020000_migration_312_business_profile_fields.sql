-- Business profile presentation fields. Business records own their public
-- directory profile; this migration adds no website-builder dependencies and
-- does not alter existing table grants or RLS policies.
CREATE OR REPLACE FUNCTION public.business_profile_tags_valid(value text[])
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
DECLARE
  tag text;
  normalized text;
  seen text[] := ARRAY[]::text[];
BEGIN
  IF value IS NULL OR cardinality(value) > 8 THEN
    RETURN false;
  END IF;

  FOREACH tag IN ARRAY value LOOP
    IF tag IS NULL THEN
      RETURN false;
    END IF;
    normalized := btrim(tag);
    IF normalized = '' OR normalized <> tag OR char_length(normalized) > 30 THEN
      RETURN false;
    END IF;
    IF lower(normalized) = ANY(seen) THEN
      RETURN false;
    END IF;
    seen := array_append(seen, lower(normalized));
  END LOOP;

  RETURN true;
END;
$function$;

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS hero_image text,
  ADD COLUMN IF NOT EXISTS hero_image_alt text,
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.businesses
  DROP CONSTRAINT IF EXISTS businesses_profile_tags_valid,
  ADD CONSTRAINT businesses_profile_tags_valid
    CHECK (public.business_profile_tags_valid(tags));

COMMENT ON COLUMN public.businesses.hero_image IS
  'Public business-profile hero image URL or storage key.';
COMMENT ON COLUMN public.businesses.hero_image_alt IS
  'Alternative text for the business-profile hero image.';
COMMENT ON COLUMN public.businesses.tags IS
  'Public business-profile tags; at most eight unique values of at most 30 characters.';
