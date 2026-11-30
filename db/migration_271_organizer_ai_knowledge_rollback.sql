-- Rollback for Migration 271: Organizer AI Knowledge Base
DROP POLICY IF EXISTS organizer_ai_knowledge_notes_delete ON public.organizer_ai_knowledge_notes;
DROP POLICY IF EXISTS organizer_ai_knowledge_notes_update ON public.organizer_ai_knowledge_notes;
DROP POLICY IF EXISTS organizer_ai_knowledge_notes_insert ON public.organizer_ai_knowledge_notes;
DROP POLICY IF EXISTS organizer_ai_knowledge_notes_select ON public.organizer_ai_knowledge_notes;
DROP TABLE IF EXISTS public.organizer_ai_knowledge_notes CASCADE;

DROP POLICY IF EXISTS organizer_ai_business_profiles_delete ON public.organizer_ai_business_profiles;
DROP POLICY IF EXISTS organizer_ai_business_profiles_update ON public.organizer_ai_business_profiles;
DROP POLICY IF EXISTS organizer_ai_business_profiles_insert ON public.organizer_ai_business_profiles;
DROP POLICY IF EXISTS organizer_ai_business_profiles_select ON public.organizer_ai_business_profiles;
DROP TABLE IF EXISTS public.organizer_ai_business_profiles CASCADE;
