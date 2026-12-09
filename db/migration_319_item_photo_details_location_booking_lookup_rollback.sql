-- Rollback for migration 319.
-- Refuse to discard photo details, added gallery photos, or item locations.
-- The rental lookup is restored to its original 12-column public projection.

BEGIN;

DO $migration_319_rollback_preflight$
DECLARE
  v_count bigint;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.products
  WHERE photo_details IS DISTINCT FROM '{}'::jsonb;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MIGRATION_319_ROLLBACK_BLOCKED: % products contain photo_details; clear them first.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.menu_items
  WHERE photo_details IS DISTINCT FROM '{}'::jsonb;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MIGRATION_319_ROLLBACK_BLOCKED: % menu_items contain photo_details; clear them first.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.menu_options
  WHERE photo_details IS DISTINCT FROM '{}'::jsonb;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MIGRATION_319_ROLLBACK_BLOCKED: % menu_options contain photo_details; clear them first.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.services
  WHERE photo_details IS DISTINCT FROM '{}'::jsonb
     OR location_label IS NOT NULL
     OR address_line IS NOT NULL
     OR city IS NOT NULL
     OR region IS NOT NULL
     OR country IS NOT NULL
     OR latitude IS NOT NULL
     OR longitude IS NOT NULL;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MIGRATION_319_ROLLBACK_BLOCKED: % services contain photo details or location data; clear them first.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.vehicle_categories
  WHERE photo_details IS DISTINCT FROM '{}'::jsonb;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MIGRATION_319_ROLLBACK_BLOCKED: % vehicle_categories contain photo_details; clear them first.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.vehicles
  WHERE photo_details IS DISTINCT FROM '{}'::jsonb
     OR location_label IS NOT NULL
     OR address_line IS NOT NULL
     OR city IS NOT NULL
     OR region IS NOT NULL
     OR country IS NOT NULL
     OR latitude IS NOT NULL
     OR longitude IS NOT NULL
     OR pg_catalog.cardinality(photo_urls) > 1
     OR (
       pg_catalog.cardinality(photo_urls) = 1
       AND photo_urls[1] IS DISTINCT FROM photo_url
     );
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MIGRATION_319_ROLLBACK_BLOCKED: % vehicles contain photo details, non-cover photos, or location data; clear or preserve them first.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.events
  WHERE photo_details IS DISTINCT FROM '{}'::jsonb;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'MIGRATION_319_ROLLBACK_BLOCKED: % events contain photo_details; clear them first.', v_count;
  END IF;
END;
$migration_319_rollback_preflight$;

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_photo_details_valid_check;
ALTER TABLE public.menu_items DROP CONSTRAINT IF EXISTS menu_items_photo_details_valid_check;
ALTER TABLE public.menu_options DROP CONSTRAINT IF EXISTS menu_options_photo_details_valid_check;
ALTER TABLE public.services DROP CONSTRAINT IF EXISTS services_photo_details_valid_check;
ALTER TABLE public.vehicle_categories DROP CONSTRAINT IF EXISTS vehicle_categories_photo_details_valid_check;
ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS vehicles_photo_details_valid_check;
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_photo_details_valid_check;

ALTER TABLE public.services DROP CONSTRAINT IF EXISTS services_item_location_valid_check;
ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS vehicles_item_location_valid_check;
ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS vehicles_photo_urls_valid_check;

ALTER TABLE public.products DROP COLUMN IF EXISTS photo_details;
ALTER TABLE public.menu_items DROP COLUMN IF EXISTS photo_details;
ALTER TABLE public.menu_options DROP COLUMN IF EXISTS photo_details;
ALTER TABLE public.services
  DROP COLUMN IF EXISTS photo_details,
  DROP COLUMN IF EXISTS location_label,
  DROP COLUMN IF EXISTS address_line,
  DROP COLUMN IF EXISTS city,
  DROP COLUMN IF EXISTS region,
  DROP COLUMN IF EXISTS country,
  DROP COLUMN IF EXISTS latitude,
  DROP COLUMN IF EXISTS longitude;
ALTER TABLE public.vehicle_categories DROP COLUMN IF EXISTS photo_details;
ALTER TABLE public.vehicles
  DROP COLUMN IF EXISTS photo_details,
  DROP COLUMN IF EXISTS location_label,
  DROP COLUMN IF EXISTS address_line,
  DROP COLUMN IF EXISTS city,
  DROP COLUMN IF EXISTS region,
  DROP COLUMN IF EXISTS country,
  DROP COLUMN IF EXISTS latitude,
  DROP COLUMN IF EXISTS longitude,
  DROP COLUMN IF EXISTS photo_urls;
ALTER TABLE public.events DROP COLUMN IF EXISTS photo_details;

DROP FUNCTION IF EXISTS public.item_photo_details_valid(jsonb, text[]);

-- Restore the prior return shape because PostgreSQL requires DROP + CREATE
-- when changing a RETURNS TABLE result type.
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
  return_branch_id uuid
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
      rb.return_branch_id
    FROM public.rental_bookings AS rb
    WHERE rb.lookup_token = p_token
    LIMIT 1;
END;
$get_public_rental_booking$;

REVOKE ALL ON FUNCTION public.get_public_rental_booking(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_rental_booking(uuid) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

