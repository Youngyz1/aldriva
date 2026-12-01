-- Rollback for Migration 272: organizer_ai_proposals status CHECK widen
--
-- WARNING: only safe to run if no row currently has status 'executing' or 'failed' — this
-- restores the original migration_270 CHECK, which would reject those values. Confirming
-- any proposal again after rolling back reproduces the original live bug (the claim UPDATE
-- is rejected by the CHECK and the row stays 'pending' forever).

ALTER TABLE public.organizer_ai_proposals
    DROP CONSTRAINT IF EXISTS organizer_ai_proposals_status_check;

ALTER TABLE public.organizer_ai_proposals
    ADD CONSTRAINT organizer_ai_proposals_status_check
    CHECK (status IN ('pending', 'confirmed', 'rejected', 'expired'));
