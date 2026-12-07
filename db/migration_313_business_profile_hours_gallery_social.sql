-- Business-owned profile hours, timezone, gallery, and social links.
-- Draft only: this migration has not been applied. The business record remains
-- the source of truth; it does not read from or write to website content.
-- RLS and grants are unchanged; writes continue through the owner/admin-guarded
-- business update action.

BEGIN;

CREATE OR REPLACE FUNCTION public.business_profile_hours_valid(p_hours jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
DECLARE
  day_key text;
  day_entry jsonb;
  range_entry jsonb;
  open_time text;
  close_time text;
  open_minutes integer;
  close_minutes integer;
  day_offset integer;
  interval_start integer;
  interval_end integer;
  range_starts integer[] := ARRAY[]::integer[];
  range_ends integer[] := ARRAY[]::integer[];
  range_count integer;
  range_index integer;
  other_index integer;
  week_minutes integer := 10080;
BEGIN
  IF p_hours IS NULL OR jsonb_typeof(p_hours) <> 'object' THEN
    RETURN false;
  END IF;

  FOR day_key, day_entry IN SELECT key, value FROM jsonb_each(p_hours) LOOP
    IF day_key NOT IN ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun') THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(day_entry) <> 'object' THEN
      RETURN false;
    END IF;

    IF day_entry ? 'closed' THEN
      IF (day_entry - 'closed') <> '{}'::jsonb OR day_entry->'closed' <> 'true'::jsonb THEN
        RETURN false;
      END IF;
      CONTINUE;
    END IF;

    IF NOT (day_entry ? 'ranges') OR (day_entry - 'ranges') <> '{}'::jsonb THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(day_entry->'ranges') <> 'array' THEN
      RETURN false;
    END IF;
    IF jsonb_array_length(day_entry->'ranges') = 0 THEN
      RETURN false;
    END IF;

    CASE day_key
      WHEN 'mon' THEN day_offset := 0;
      WHEN 'tue' THEN day_offset := 1;
      WHEN 'wed' THEN day_offset := 2;
      WHEN 'thu' THEN day_offset := 3;
      WHEN 'fri' THEN day_offset := 4;
      WHEN 'sat' THEN day_offset := 5;
      WHEN 'sun' THEN day_offset := 6;
      ELSE RETURN false;
    END CASE;

    FOR range_entry IN SELECT value FROM jsonb_array_elements(day_entry->'ranges') AS ranges(value) LOOP
      IF jsonb_typeof(range_entry) <> 'object' THEN
        RETURN false;
      END IF;
      IF (range_entry - 'open' - 'close') <> '{}'::jsonb
         OR NOT (range_entry ? 'open')
         OR NOT (range_entry ? 'close') THEN
        RETURN false;
      END IF;
      IF jsonb_typeof(range_entry->'open') <> 'string'
         OR jsonb_typeof(range_entry->'close') <> 'string' THEN
        RETURN false;
      END IF;

      open_time := range_entry->>'open';
      close_time := range_entry->>'close';
      IF open_time IS NULL OR close_time IS NULL
         OR open_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
         OR close_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
        RETURN false;
      END IF;

      open_minutes := split_part(open_time, ':', 1)::integer * 60
        + split_part(open_time, ':', 2)::integer;
      close_minutes := split_part(close_time, ':', 1)::integer * 60
        + split_part(close_time, ':', 2)::integer;
      IF open_minutes = close_minutes THEN
        RETURN false;
      END IF;
      -- 00:00-23:59 is the editor's Open 24 hours representation.
      -- A close time earlier than its open time represents an overnight range.
      interval_start := day_offset * 1440 + open_minutes;
      interval_end := day_offset * 1440 + CASE
        WHEN close_minutes > open_minutes THEN close_minutes
        ELSE 1440 + close_minutes
      END;
      range_starts := array_append(range_starts, interval_start);
      range_ends := array_append(range_ends, interval_end);
    END LOOP;
  END LOOP;

  -- Reject overlapping ranges across the weekly schedule, including ranges
  -- that cross midnight (Sunday is compared circularly with Monday).
  range_count := coalesce(array_length(range_starts, 1), 0);
  FOR range_index IN 1..range_count LOOP
    FOR other_index IN (range_index + 1)..range_count LOOP
      IF (range_starts[range_index] < range_ends[other_index]
          AND range_starts[other_index] < range_ends[range_index])
         OR (range_starts[range_index] < range_ends[other_index] - week_minutes
             AND range_starts[other_index] - week_minutes < range_ends[range_index])
         OR (range_starts[range_index] < range_ends[other_index] + week_minutes
             AND range_starts[other_index] + week_minutes < range_ends[range_index]) THEN
        RETURN false;
      END IF;
    END LOOP;
  END LOOP;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.business_profile_gallery_valid(p_gallery jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
DECLARE
  photo jsonb;
  image_url text;
  alt_text text;
BEGIN
  IF p_gallery IS NULL OR jsonb_typeof(p_gallery) <> 'array' THEN
    RETURN false;
  END IF;
  IF jsonb_array_length(p_gallery) > 12 THEN
    RETURN false;
  END IF;

  FOR photo IN SELECT value FROM jsonb_array_elements(p_gallery) AS items(value) LOOP
    IF jsonb_typeof(photo) <> 'object' THEN
      RETURN false;
    END IF;
    IF (photo - 'url' - 'alt') <> '{}'::jsonb
       OR NOT (photo ? 'url') OR NOT (photo ? 'alt') THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(photo->'url') <> 'string'
       OR jsonb_typeof(photo->'alt') <> 'string' THEN
      RETURN false;
    END IF;
    image_url := photo->>'url';
    alt_text := photo->>'alt';
    IF image_url IS NULL OR image_url = '' OR image_url <> btrim(image_url)
       OR char_length(image_url) > 2048
       OR image_url !~* '^https://[^/]+(/.*)?$'
       OR substring(image_url FROM 9) ~ '[[:space:]]' THEN
      RETURN false;
    END IF;
    IF alt_text IS NULL OR alt_text <> btrim(alt_text)
       OR char_length(alt_text) NOT BETWEEN 1 AND 300 THEN
      RETURN false;
    END IF;
  END LOOP;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.business_profile_social_links_valid(p_links jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
DECLARE
  platform text;
  link_value jsonb;
  link_url text;
  matches_platform boolean;
BEGIN
  IF p_links IS NULL OR jsonb_typeof(p_links) <> 'object' THEN
    RETURN false;
  END IF;

  FOR platform, link_value IN SELECT key, value FROM jsonb_each(p_links) LOOP
    IF platform NOT IN ('facebook', 'instagram', 'x', 'tiktok', 'youtube', 'linkedin')
       OR jsonb_typeof(link_value) <> 'string' THEN
      RETURN false;
    END IF;
    link_url := link_value #>> '{}';
    IF link_url IS NULL OR link_url = '' OR link_url <> btrim(link_url)
       OR char_length(link_url) > 2048 THEN
      RETURN false;
    END IF;

    matches_platform := CASE platform
      WHEN 'facebook' THEN link_url ~* '^https://(www\.|m\.)?facebook\.com/[^[:space:]]+$'
      WHEN 'instagram' THEN link_url ~* '^https://(www\.)?instagram\.com/[^[:space:]]+$'
      WHEN 'x' THEN link_url ~* '^https://(www\.)?(x\.com|twitter\.com)/[^[:space:]]+$'
      WHEN 'tiktok' THEN link_url ~* '^https://(www\.)?tiktok\.com/[^[:space:]]+$'
      WHEN 'youtube' THEN link_url ~* '^https://(www\.)?youtube\.com/[^[:space:]]+$'
        OR link_url ~* '^https://youtu\.be/[^[:space:]]+$'
      WHEN 'linkedin' THEN link_url ~* '^https://(www\.)?linkedin\.com/[^[:space:]]+$'
      ELSE false
    END;
    IF NOT matches_platform THEN
      RETURN false;
    END IF;
  END LOOP;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.business_profile_timezone_valid(p_timezone text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog
AS $function$
BEGIN
  IF p_timezone IS NULL THEN
    RETURN true;
  END IF;
  IF p_timezone = '' OR p_timezone <> btrim(p_timezone) OR char_length(p_timezone) > 100 THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM pg_catalog.pg_timezone_names AS zones WHERE zones.name = p_timezone
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_business_profile_timezone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
  IF NOT public.business_profile_timezone_valid(NEW.timezone) THEN
    RAISE EXCEPTION 'Business timezone must be a valid IANA time zone identifier.'
      USING ERRCODE = '23514', CONSTRAINT = 'businesses_profile_timezone_iana';
  END IF;
  RETURN NEW;
END;
$function$;

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS opening_hours jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS timezone text,
  ADD COLUMN IF NOT EXISTS gallery jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS social_links jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.businesses
  DROP CONSTRAINT IF EXISTS businesses_profile_hours_valid,
  DROP CONSTRAINT IF EXISTS businesses_profile_timezone_shape_valid,
  DROP CONSTRAINT IF EXISTS businesses_profile_gallery_valid,
  DROP CONSTRAINT IF EXISTS businesses_profile_social_links_valid,
  ADD CONSTRAINT businesses_profile_hours_valid
    CHECK (public.business_profile_hours_valid(opening_hours)),
  ADD CONSTRAINT businesses_profile_timezone_shape_valid
    CHECK (timezone IS NULL OR (timezone <> '' AND timezone = btrim(timezone) AND char_length(timezone) <= 100)),
  ADD CONSTRAINT businesses_profile_gallery_valid
    CHECK (public.business_profile_gallery_valid(gallery)),
  ADD CONSTRAINT businesses_profile_social_links_valid
    CHECK (public.business_profile_social_links_valid(social_links));

DROP TRIGGER IF EXISTS trg_businesses_profile_timezone_valid ON public.businesses;
CREATE TRIGGER trg_businesses_profile_timezone_valid
  BEFORE INSERT OR UPDATE OF timezone ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.validate_business_profile_timezone();

COMMENT ON COLUMN public.businesses.opening_hours IS
  'Business-owned weekly hours: {day:{closed:true}} or {day:{ranges:[{open:HH:MM,close:HH:MM}]}}; close before open means overnight; Open 24 hours is 00:00-23:59.';
COMMENT ON COLUMN public.businesses.timezone IS
  'Business-owned IANA time zone; nullable until the business configures local hours.';
COMMENT ON COLUMN public.businesses.gallery IS
  'Business-owned ordered image list, up to 12 {url,alt} records.';
COMMENT ON COLUMN public.businesses.social_links IS
  'Business-owned allowlisted HTTPS social profile URLs keyed by platform.';

NOTIFY pgrst, 'reload schema';
COMMIT;
