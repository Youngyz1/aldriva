-- Rollback for Migration 270: Organizer AI Action Proposals
DROP POLICY IF EXISTS organizer_ai_proposals_update ON public.organizer_ai_proposals;
DROP POLICY IF EXISTS organizer_ai_proposals_insert ON public.organizer_ai_proposals;
DROP POLICY IF EXISTS organizer_ai_proposals_select ON public.organizer_ai_proposals;
DROP TABLE IF EXISTS public.organizer_ai_proposals CASCADE;
