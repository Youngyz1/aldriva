-- Migration 319: generic item photo details, item locations, and safe rental lookup label.
-- Additive only: existing photo covers and readers remain unchanged.
-- Requires migration 317's public.multi_photo_url_list_valid(text[]).

BEGIN;

-- Validate photo metadata and require its URL keys to remain in the item's
-- current photo sources. Callers should remove a metadata key when removing
-- its URL from those sources.
CREATE OR REPLACE FUNCTION public.item_photo_details_valid(
  p_details jsonb,
  p_photo_urls text[]
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $item_photo_details_valid$
DECLARE
  v_photo_url text;
  v_photo_detail jsonb;
  v_key_count integer := 0;
BEGIN
  IF p_details IS NULL
    OR pg_catalog.jsonb_typeof(p_details) IS DISTINCT FROM 'object'
  THEN
    RETURN false;
  END IF;

  FOR v_photo_url, v_photo_detail IN
    SELECT entry.key, entry.value
    FROM pg_catalog.jsonb_each(p_details) AS entry(key, value)
  LOOP
    v_key_count := v_key_count + 1;
    IF v_key_count > 8 THEN
      RETURN false;
    END IF;

    IF NOT public.multi_photo_url_list_valid(ARRAY[v_photo_url]::text[]) THEN
      RETURN false;
    END IF;

    IF NOT COALESCE(
      v_photo_url = ANY(COALESCE(p_photo_urls, ARRAY[]::text[])),
      false
    ) THEN
      RETURN false;
    END IF;

    IF pg_catalog.jsonb_typeof(v_photo_detail) IS DISTINCT FROM 'object' THEN
      RETURN false;
    END IF;

    IF (v_photo_detail - 'alt' - 'label' - 'description') <> '{}'::jsonb THEN
      RETURN false;
    END IF;

    IF pg_catalog.jsonb_typeof(v_photo_detail -> 'alt') IS NOT NULL
      AND (
        pg_catalog.jsonb_typeof(v_photo_detail -> 'alt') IS DISTINCT FROM 'string'
        OR pg_catalog.char_length(v_photo_detail ->> 'alt') > 300
      )
    THEN
      RETURN false;
    END IF;

    IF pg_catalog.jsonb_typeof(v_photo_detail -> 'label') IS NOT NULL
      AND (
        pg_catalog.jsonb_typeof(v_photo_detail -> 'label') IS DISTINCT FROM 'string'
        OR pg_catalog.char_length(v_photo_detail ->> 'label') > 80
      )
    THEN
      RETURN false;
    END IF;

    IF pg_catalog.jsonb_typeof(v_photo_detail -> 'description') IS NOT NULL
      AND (
        pg_catalog.jsonb_typeof(v_photo_detail -> 'description') IS DISTINCT FROM 'string'
        OR pg_catalog.char_length(v_photo_detail ->> 'description') > 500
      )
    THEN
      RETURN false;
    END IF;
  END LOOP;

  RETURN true;
END;
$item_photo_details_valid$;

COMMENT ON FUNCTION public.item_photo_details_valid(jsonb, text[]) IS
  'Validates an object of up to 8 HTTPS photo URLs, each mapped to an object with only optional string alt (300), label (80), and description (500); keys must be present in the supplied photo URL sources.';

-- Vehicles gain a multi-photo list beside the unchanged legacy cover.
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS photo_urls text[] NOT NULL DEFAULT '{}'::text[];

UPDATE public.vehicles
SET photo_urls = ARRAY[photo_url]
WHERE photo_urls = '{}'::text[]
  AND photo_url IS NOT NULL
  AND public.multi_photo_url_list_valid(ARRAY[photo_url]);

DO $vehicle_photo_urls_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.vehicles'::regclass
      AND conname = 'vehicles_photo_urls_valid_check'
  ) THEN
    ALTER TABLE public.vehicles
      ADD CONSTRAINT vehicles_photo_urls_valid_check
      CHECK (public.multi_photo_url_list_valid(photo_urls));
  END IF;
END;
$vehicle_photo_urls_constraint$;

COMMENT ON COLUMN public.vehicles.photo_urls IS
  'Ordered per-vehicle photo list beside unchanged photo_url; valid legacy covers are backfilled. Item location overrides branch location, which overrides the linked business address.';

-- One metadata map per item, scoped to its existing gallery and cover URLs.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS photo_details jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS photo_details jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.menu_options
  ADD COLUMN IF NOT EXISTS photo_details jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS photo_details jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.vehicle_categories
  ADD COLUMN IF NOT EXISTS photo_details jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS photo_details jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS photo_details jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $item_photo_details_constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.products'::regclass AND conname = 'products_photo_details_valid_check') THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_photo_details_valid_check
      CHECK (public.item_photo_details_valid(
        photo_details,
        COALESCE(images, ARRAY[]::text[]) || COALESCE(preview_images, ARRAY[]::text[]) || ARRAY[cover_image_url]::text[]
      ));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.menu_items'::regclass AND conname = 'menu_items_photo_details_valid_check') THEN
    ALTER TABLE public.menu_items
      ADD CONSTRAINT menu_items_photo_details_valid_check
      CHECK (public.item_photo_details_valid(
        photo_details,
        COALESCE(image_urls, ARRAY[]::text[]) || ARRAY[image_url]::text[]
      ));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.menu_options'::regclass AND conname = 'menu_options_photo_details_valid_check') THEN
    ALTER TABLE public.menu_options
      ADD CONSTRAINT menu_options_photo_details_valid_check
      CHECK (public.item_photo_details_valid(
        photo_details,
        ARRAY[image_url]::text[]
      ));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.services'::regclass AND conname = 'services_photo_details_valid_check') THEN
    ALTER TABLE public.services
      ADD CONSTRAINT services_photo_details_valid_check
      CHECK (public.item_photo_details_valid(
        photo_details,
        COALESCE(image_urls, ARRAY[]::text[]) || ARRAY[image_url, hero_image_url]::text[]
      ));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.vehicle_categories'::regclass AND conname = 'vehicle_categories_photo_details_valid_check') THEN
    ALTER TABLE public.vehicle_categories
      ADD CONSTRAINT vehicle_categories_photo_details_valid_check
      CHECK (public.item_photo_details_valid(
        photo_details,
        COALESCE(photo_urls, ARRAY[]::text[]) || ARRAY[photo_url]::text[]
      ));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.vehicles'::regclass AND conname = 'vehicles_photo_details_valid_check') THEN
    ALTER TABLE public.vehicles
      ADD CONSTRAINT vehicles_photo_details_valid_check
      CHECK (public.item_photo_details_valid(
        photo_details,
        COALESCE(photo_urls, ARRAY[]::text[]) || ARRAY[photo_url]::text[]
      ));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.events'::regclass AND conname = 'events_photo_details_valid_check') THEN
    ALTER TABLE public.events
      ADD CONSTRAINT events_photo_details_valid_check
      CHECK (public.item_photo_details_valid(
        photo_details,
        ARRAY[banner]::text[]
      ));
  END IF;
END;
$item_photo_details_constraints$;

COMMENT ON COLUMN public.products.photo_details IS 'Per-photo metadata keyed by a URL in images, preview_images, or cover_image_url; keys are validated in the database.';
COMMENT ON COLUMN public.menu_items.photo_details IS 'Per-photo metadata keyed by a URL in image_urls or image_url; keys are validated in the database.';
COMMENT ON COLUMN public.menu_options.photo_details IS 'Per-photo metadata keyed by the current image_url; keys are validated in the database.';
COMMENT ON COLUMN public.services.photo_details IS 'Per-photo metadata keyed by a URL in image_urls, image_url, or hero_image_url; keys are validated in the database.';
COMMENT ON COLUMN public.vehicle_categories.photo_details IS 'Per-photo metadata keyed by a URL in photo_urls or photo_url; keys are validated in the database.';
COMMENT ON COLUMN public.vehicles.photo_details IS 'Per-photo metadata keyed by a URL in photo_urls or photo_url; keys are validated in the database.';
COMMENT ON COLUMN public.events.photo_details IS 'Per-photo metadata keyed by the event banner URL; keys are validated in the database.';

-- Item location overrides are nullable. Resolve item fields first, then the
-- associated branch, then the linked business address.
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS location_label text,
  ADD COLUMN IF NOT EXISTS address_line text,
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS region text,
  ADD COLUMN IF NOT EXISTS country text,
  ADD COLUMN IF NOT EXISTS latitude numeric(9,6),
  ADD COLUMN IF NOT EXISTS longitude numeric(9,6);

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS location_label text,
  ADD COLUMN IF NOT EXISTS address_line text,
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS region text,
  ADD COLUMN IF NOT EXISTS country text,
  ADD COLUMN IF NOT EXISTS latitude numeric(9,6),
  ADD COLUMN IF NOT EXISTS longitude numeric(9,6);

DO $item_location_constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.services'::regclass AND conname = 'services_item_location_valid_check') THEN
    ALTER TABLE public.services
      ADD CONSTRAINT services_item_location_valid_check CHECK (
        (location_label IS NULL OR pg_catalog.char_length(location_label) <= 120)
        AND (address_line IS NULL OR pg_catalog.char_length(address_line) <= 300)
        AND (city IS NULL OR pg_catalog.char_length(city) <= 120)
        AND (region IS NULL OR pg_catalog.char_length(region) <= 120)
        AND (country IS NULL OR country ~ '^[A-Z]{2}$')
        AND (latitude IS NULL OR latitude BETWEEN -90 AND 90)
        AND (longitude IS NULL OR longitude BETWEEN -180 AND 180)
        AND ((latitude IS NULL) = (longitude IS NULL))
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.vehicles'::regclass AND conname = 'vehicles_item_location_valid_check') THEN
    ALTER TABLE public.vehicles
      ADD CONSTRAINT vehicles_item_location_valid_check CHECK (
        (location_label IS NULL OR pg_catalog.char_length(location_label) <= 120)
        AND (address_line IS NULL OR pg_catalog.char_length(address_line) <= 300)
        AND (city IS NULL OR pg_catalog.char_length(city) <= 120)
        AND (region IS NULL OR pg_catalog.char_length(region) <= 120)
        AND (country IS NULL OR country ~ '^[A-Z]{2}$')
        AND (latitude IS NULL OR latitude BETWEEN -90 AND 90)
        AND (longitude IS NULL OR longitude BETWEEN -180 AND 180)
        AND ((latitude IS NULL) = (longitude IS NULL))
      );
  END IF;
END;
$item_location_constraints$;

COMMENT ON COLUMN public.services.location_label IS
  'Per-service location override. Resolve item location first, then the relevant branch, then the linked business address.';
COMMENT ON COLUMN public.vehicles.location_label IS
  'Per-vehicle location override. Resolve item location first, then branch_id location, then the linked business address.';
COMMENT ON COLUMN public.services.country IS 'Nullable uppercase ISO 3166-1 alpha-2 country code.';
COMMENT ON COLUMN public.vehicles.country IS 'Nullable uppercase ISO 3166-1 alpha-2 country code.';

-- PostgreSQL cannot change a RETURNS TABLE row type with CREATE OR REPLACE.
-- Recreate the token lookup and append only the safe vehicle label.
DROP FUNCTION IF EXISTS public.get_public_rental_booking(uuid);
CREATE FUNCTION public.get_public_rental_booking(p_token uuid)
RETURNS TABLE (
  booking_number text,
  status text,
  starts_at timestamptz,
  ends_at timestamptz,
  rental_amount numeric,
  snapshot_currency text,
  payment_status text,
  deposit_required_amount numeric,
  deposit_status text,
  customer_name text,
  pickup_branch_id uuid,
  return_branch_id uuid,
  vehicle_label text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $get_public_rental_booking$
BEGIN
  RETURN QUERY
    SELECT
      rb.booking_number,
      rb.status,
      rb.starts_at,
      rb.ends_at,
      rb.rental_amount,
      rb.snapshot_currency,
      rb.payment_status,
      rb.deposit_required_amount,
      rb.deposit_status,
      rb.customer_name,
      rb.pickup_branch_id,
      rb.return_branch_id,
      NULLIF(pg_catalog.concat_ws(' ', v.year::text, v.make, v.model), '')
    FROM public.rental_bookings AS rb
    LEFT JOIN public.vehicles AS v
      ON v.id = rb.vehicle_id
      AND v.business_id = rb.business_id
      AND v.organizer_id = rb.organizer_id
    WHERE rb.lookup_token = p_token
    LIMIT 1;
END;
$get_public_rental_booking$;

REVOKE ALL ON FUNCTION public.get_public_rental_booking(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_rental_booking(uuid) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

