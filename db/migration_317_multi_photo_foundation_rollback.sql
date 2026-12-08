-- migration_317_multi_photo_foundation_rollback.sql
-- Refuse to discard gallery photos that the legacy cover columns cannot keep.

BEGIN;

DO $photo_list_rollback_guard$
DECLARE
  v_gallery_rows bigint;
BEGIN
  SELECT pg_catalog.count(*)
  INTO v_gallery_rows
  FROM (
    SELECT 1
    FROM public.vehicle_categories
    WHERE pg_catalog.cardinality(photo_urls) > 1
       OR (pg_catalog.cardinality(photo_urls) = 1 AND photo_urls[1] IS DISTINCT FROM photo_url)
    UNION ALL
    SELECT 1
    FROM public.menu_items
    WHERE pg_catalog.cardinality(image_urls) > 1
       OR (pg_catalog.cardinality(image_urls) = 1 AND image_urls[1] IS DISTINCT FROM image_url)
    UNION ALL
    SELECT 1
    FROM public.services
    WHERE pg_catalog.cardinality(image_urls) > 1
       OR (pg_catalog.cardinality(image_urls) = 1 AND image_urls[1] IS DISTINCT FROM image_url)
  ) AS gallery_rows;

  IF v_gallery_rows > 0 THEN
    RAISE EXCEPTION
      'MIGRATION_317_ROLLBACK_BLOCKED: % row(s) contain gallery data not preserved by the legacy cover columns.',
      v_gallery_rows;
  END IF;
END;
$photo_list_rollback_guard$;

ALTER TABLE public.vehicle_categories
  DROP CONSTRAINT IF EXISTS vehicle_categories_photo_urls_valid_check;
ALTER TABLE public.menu_items
  DROP CONSTRAINT IF EXISTS menu_items_image_urls_valid_check;
ALTER TABLE public.services
  DROP CONSTRAINT IF EXISTS services_image_urls_valid_check;

ALTER TABLE public.vehicle_categories DROP COLUMN IF EXISTS photo_urls;
ALTER TABLE public.menu_items DROP COLUMN IF EXISTS image_urls;
ALTER TABLE public.services DROP COLUMN IF EXISTS image_urls;

DROP FUNCTION IF EXISTS public.multi_photo_url_list_valid(text[]);

COMMIT;
