-- Rollback for migration_313_business_profile_hours_gallery_social.sql.
-- This removes only fields introduced by that draft migration.

BEGIN;

DROP TRIGGER IF EXISTS trg_businesses_profile_timezone_valid ON public.businesses;

ALTER TABLE public.businesses
  DROP CONSTRAINT IF EXISTS businesses_profile_hours_valid,
  DROP CONSTRAINT IF EXISTS businesses_profile_timezone_shape_valid,
  DROP CONSTRAINT IF EXISTS businesses_profile_gallery_valid,
  DROP CONSTRAINT IF EXISTS businesses_profile_social_links_valid,
  DROP COLUMN IF EXISTS opening_hours,
  DROP COLUMN IF EXISTS timezone,
  DROP COLUMN IF EXISTS gallery,
  DROP COLUMN IF EXISTS social_links;

DROP FUNCTION IF EXISTS public.validate_business_profile_timezone();
DROP FUNCTION IF EXISTS public.business_profile_timezone_valid(text);
DROP FUNCTION IF EXISTS public.business_profile_social_links_valid(jsonb);
DROP FUNCTION IF EXISTS public.business_profile_gallery_valid(jsonb);
DROP FUNCTION IF EXISTS public.business_profile_hours_valid(jsonb);

NOTIFY pgrst, 'reload schema';
COMMIT;
