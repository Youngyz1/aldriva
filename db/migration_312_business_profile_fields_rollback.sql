-- Roll back business profile presentation fields.
ALTER TABLE public.businesses
  DROP CONSTRAINT IF EXISTS businesses_profile_tags_valid,
  DROP COLUMN IF EXISTS hero_image,
  DROP COLUMN IF EXISTS hero_image_alt,
  DROP COLUMN IF EXISTS tags;

DROP FUNCTION IF EXISTS public.business_profile_tags_valid(text[]);
