-- Expand the existing homepage hero ring to its planned 30 fixed slots.
-- Slot contents, RLS, grants, and the updated-at trigger stay unchanged.

BEGIN;

ALTER TABLE public.homepage_hero_cards
  DROP CONSTRAINT IF EXISTS homepage_hero_cards_slot_check;

ALTER TABLE public.homepage_hero_cards
  ADD CONSTRAINT homepage_hero_cards_slot_check
  CHECK (slot BETWEEN 1 AND 30);

COMMIT;
