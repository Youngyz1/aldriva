-- Fail closed if a slot above 10 still exists; do not delete card rows.

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.homepage_hero_cards WHERE slot > 10
  ) THEN
    RAISE EXCEPTION 'Cannot roll back migration 307 while homepage hero slots above 10 exist';
  END IF;
END
$$;

ALTER TABLE public.homepage_hero_cards
  DROP CONSTRAINT IF EXISTS homepage_hero_cards_slot_check;

ALTER TABLE public.homepage_hero_cards
  ADD CONSTRAINT homepage_hero_cards_slot_check
  CHECK (slot BETWEEN 1 AND 10);

COMMIT;
