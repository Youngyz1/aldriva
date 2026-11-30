-- Migration 271: Organizer AI Knowledge Base (Business Profile & Knowledge Notes)
-- Enables organizers to teach the AI assistant about their business policies, opening hours, tone, and house rules.
-- Strict tenant isolation via is_entity_member, limits enforced, audited via ai_tool_invocations.

-- ── 1. Business Profile (1 row per tenant) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.organizer_ai_business_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL UNIQUE REFERENCES public.organizers(id) ON DELETE CASCADE,
    what_business_does TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    opening_hours TEXT NOT NULL DEFAULT '',
    tone_of_voice TEXT NOT NULL DEFAULT '',
    house_rules TEXT NOT NULL DEFAULT '',
    contact_routing TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_organizer_ai_business_profiles_tenant_id
    ON public.organizer_ai_business_profiles(tenant_id);

ALTER TABLE public.organizer_ai_business_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS organizer_ai_business_profiles_select ON public.organizer_ai_business_profiles;
CREATE POLICY organizer_ai_business_profiles_select ON public.organizer_ai_business_profiles
    FOR SELECT TO authenticated
    USING (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager','editor','finance','viewer'])
        OR EXISTS (
            SELECT 1 FROM public.profiles
            WHERE profiles.id = auth.uid()
              AND profiles.role = 'admin'
              AND profiles.status = 'active'
        )
    );

DROP POLICY IF EXISTS organizer_ai_business_profiles_insert ON public.organizer_ai_business_profiles;
CREATE POLICY organizer_ai_business_profiles_insert ON public.organizer_ai_business_profiles
    FOR INSERT TO authenticated
    WITH CHECK (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager'])
    );

DROP POLICY IF EXISTS organizer_ai_business_profiles_update ON public.organizer_ai_business_profiles;
CREATE POLICY organizer_ai_business_profiles_update ON public.organizer_ai_business_profiles
    FOR UPDATE TO authenticated
    USING (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager'])
    )
    WITH CHECK (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager'])
    );

DROP POLICY IF EXISTS organizer_ai_business_profiles_delete ON public.organizer_ai_business_profiles;
CREATE POLICY organizer_ai_business_profiles_delete ON public.organizer_ai_business_profiles
    FOR DELETE TO authenticated
    USING (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager'])
    );

COMMENT ON TABLE public.organizer_ai_business_profiles IS 'Tenant business profile and instructions loaded into the AI assistant context.';

-- ── 2. Knowledge Notes (Up to 100 notes per tenant) ─────────────────────────
CREATE TABLE IF NOT EXISTS public.organizer_ai_knowledge_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES public.organizers(id) ON DELETE CASCADE,
    title VARCHAR(100) NOT NULL,
    body VARCHAR(1500) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    updated_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT chk_knowledge_notes_title_len CHECK (char_length(trim(title)) > 0 AND char_length(title) <= 100),
    CONSTRAINT chk_knowledge_notes_body_len CHECK (char_length(trim(body)) > 0 AND char_length(body) <= 1500)
);

CREATE INDEX IF NOT EXISTS idx_organizer_ai_knowledge_notes_tenant_id
    ON public.organizer_ai_knowledge_notes(tenant_id);

CREATE INDEX IF NOT EXISTS idx_organizer_ai_knowledge_notes_tenant_created
    ON public.organizer_ai_knowledge_notes(tenant_id, created_at DESC);

ALTER TABLE public.organizer_ai_knowledge_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS organizer_ai_knowledge_notes_select ON public.organizer_ai_knowledge_notes;
CREATE POLICY organizer_ai_knowledge_notes_select ON public.organizer_ai_knowledge_notes
    FOR SELECT TO authenticated
    USING (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager','editor','finance','viewer'])
        OR EXISTS (
            SELECT 1 FROM public.profiles
            WHERE profiles.id = auth.uid()
              AND profiles.role = 'admin'
              AND profiles.status = 'active'
        )
    );

DROP POLICY IF EXISTS organizer_ai_knowledge_notes_insert ON public.organizer_ai_knowledge_notes;
CREATE POLICY organizer_ai_knowledge_notes_insert ON public.organizer_ai_knowledge_notes
    FOR INSERT TO authenticated
    WITH CHECK (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager'])
    );

DROP POLICY IF EXISTS organizer_ai_knowledge_notes_update ON public.organizer_ai_knowledge_notes;
CREATE POLICY organizer_ai_knowledge_notes_update ON public.organizer_ai_knowledge_notes
    FOR UPDATE TO authenticated
    USING (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager'])
    )
    WITH CHECK (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager'])
    );

DROP POLICY IF EXISTS organizer_ai_knowledge_notes_delete ON public.organizer_ai_knowledge_notes;
CREATE POLICY organizer_ai_knowledge_notes_delete ON public.organizer_ai_knowledge_notes
    FOR DELETE TO authenticated
    USING (
        is_entity_member(tenant_id, ARRAY['owner','admin','manager'])
    );

COMMENT ON TABLE public.organizer_ai_knowledge_notes IS 'Short titled knowledge notes retrieved contextually by the organizer AI assistant.';
