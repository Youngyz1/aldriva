-- Migration 272: organizer_ai_proposals status CHECK must allow 'executing' and 'failed'
--
-- Root cause of the live Confirm-is-broken bug: migration_270's status CHECK only allowed
-- ('pending', 'confirmed', 'rejected', 'expired'). confirmActionProposalAction
-- (lib/actions/organizer-ai.ts) uses a two-phase atomic claim to make concurrent confirms
-- safe: UPDATE status 'pending' -> 'executing' BEFORE running any side effect, then
-- 'executing' -> 'confirmed' on success or 'executing' -> 'failed' on error. Neither
-- 'executing' nor 'failed' was in the CHECK, so on the real database every claim UPDATE was
-- rejected outright by Postgres (a check-violation error, not "0 rows matched"), the proposal
-- never left 'pending', and the code's all errors are empty-result-equivalent handling made
-- that look identical to "already confirmed or no longer pending". Unit tests never caught
-- this because the in-memory test mock (lib/ai/__tests__/organizer-ai-round1.test.cjs)
-- has no CHECK constraint of its own to violate.
--
-- Fix: widen the CHECK to the full set of statuses the code actually assigns. No new
-- columns; every column confirmActionProposalAction/rejectActionProposalAction/
-- getPendingProposalsAction/organizer-tools.ts proposal inserts write already exists on
-- this table (see db/tests/migration_272_checks.sql for the full write-vs-schema audit).

ALTER TABLE public.organizer_ai_proposals
    DROP CONSTRAINT IF EXISTS organizer_ai_proposals_status_check;

ALTER TABLE public.organizer_ai_proposals
    ADD CONSTRAINT organizer_ai_proposals_status_check
    CHECK (status IN ('pending', 'confirmed', 'rejected', 'expired', 'executing', 'failed'));
