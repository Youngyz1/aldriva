-- migration_317_multi_photo_foundation.sql
-- Add validated photo lists beside the existing cover columns. The cover
-- columns remain unchanged and continue to serve current readers.
-- Dashboard writers must persist the ordered list and set the legacy cover
-- column to the first list item (or NULL when the list is empty).

BEGIN;

CREATE OR REPLACE FUNCTION public.multi_photo_url_list_valid(p_urls text[])
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
STRICT
SET search_path = pg_catalog
AS $multi_photo_url_list_valid$
DECLARE
  v_url text;
  v_seen text[] := ARRAY[]::text[];
BEGIN
  IF pg_catalog.cardinality(p_urls) > 8 THEN
    RETURN false;
  END IF;

  FOREACH v_url IN ARRAY p_urls LOOP
    IF v_url IS NULL
      OR pg_catalog.char_length(v_url) > 2048
      OR v_url <> pg_catalog.btrim(v_url)
      OR v_url ~ '[[:space:]]'
      OR v_url !~ '^https://[^/?#[:space:]]+([/?#][^[:space:]]*)?$'
    THEN
      RETURN false;
    END IF;

    IF v_url = ANY(v_seen) THEN
      RETURN false;
    END IF;

    v_seen := pg_catalog.array_append(v_seen, v_url);
  END LOOP;

  RETURN true;
END;
$multi_photo_url_list_valid$;

ALTER TABLE public.vehicle_categories
  ADD COLUMN IF NOT EXISTS photo_urls text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS image_urls text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS image_urls text[] NOT NULL DEFAULT '{}'::text[];

-- Invalid legacy covers deliberately leave the new list empty. Existing
-- readers continue using the old cover column; readers of the list must fall
-- back to that cover when the list is empty or unavailable.
UPDATE public.vehicle_categories
SET photo_urls = ARRAY[photo_url]
WHERE photo_urls = '{}'::text[]
  AND photo_url IS NOT NULL
  AND public.multi_photo_url_list_valid(ARRAY[photo_url]);

UPDATE public.menu_items
SET image_urls = ARRAY[image_url]
WHERE image_urls = '{}'::text[]
  AND image_url IS NOT NULL
  AND public.multi_photo_url_list_valid(ARRAY[image_url]);

UPDATE public.services
SET image_urls = ARRAY[image_url]
WHERE image_urls = '{}'::text[]
  AND image_url IS NOT NULL
  AND public.multi_photo_url_list_valid(ARRAY[image_url]);

DO $photo_list_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.vehicle_categories'::regclass
      AND conname = 'vehicle_categories_photo_urls_valid_check'
  ) THEN
    ALTER TABLE public.vehicle_categories
      ADD CONSTRAINT vehicle_categories_photo_urls_valid_check
      CHECK (public.multi_photo_url_list_valid(photo_urls));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.menu_items'::regclass
      AND conname = 'menu_items_image_urls_valid_check'
  ) THEN
    ALTER TABLE public.menu_items
      ADD CONSTRAINT menu_items_image_urls_valid_check
      CHECK (public.multi_photo_url_list_valid(image_urls));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.services'::regclass
      AND conname = 'services_image_urls_valid_check'
  ) THEN
    ALTER TABLE public.services
      ADD CONSTRAINT services_image_urls_valid_check
      CHECK (public.multi_photo_url_list_valid(image_urls));
  END IF;
END;
$photo_list_constraints$;

COMMENT ON FUNCTION public.multi_photo_url_list_valid(text[]) IS
  'Validates an ordered photo URL list: up to 8 unique, trimmed HTTPS URLs, each at most 2048 characters with no whitespace.';
COMMENT ON COLUMN public.vehicle_categories.photo_urls IS
  'Ordered gallery beside photo_url. Dashboard writers save this list and keep photo_url equal to its first item; list readers fall back to photo_url when this list is empty or unavailable.';
COMMENT ON COLUMN public.menu_items.image_urls IS
  'Ordered gallery beside image_url. Dashboard writers save this list and keep image_url equal to its first item; list readers fall back to image_url when this list is empty or unavailable.';
COMMENT ON COLUMN public.services.image_urls IS
  'Ordered gallery beside image_url; hero_image_url remains separate. Dashboard writers save this list and keep image_url equal to its first item; list readers fall back to image_url when this list is empty or unavailable.';

COMMIT;
