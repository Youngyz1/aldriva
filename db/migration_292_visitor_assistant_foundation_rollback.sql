-- migration_292_visitor_assistant_foundation_rollback.sql
-- Removes ONLY what migration_292_visitor_assistant_foundation.sql added.
--
-- WARNING: Dropping public.visitor_guides deletes ALL visitor guides and their
-- translations permanently. Do NOT run this rollback against an environment
-- with real guide content without taking a backup first.

BEGIN;

DROP FUNCTION IF EXISTS public.reserve_visitor_model_call(integer);
DROP FUNCTION IF EXISTS public.consume_visitor_session_turn(text, integer, integer);

DELETE FROM public.platform_settings
WHERE key = 'visitor_assistant_enabled';

DROP TABLE IF EXISTS public.visitor_assistant_daily_usage;
DROP TABLE IF EXISTS public.visitor_assistant_sessions;
DROP TABLE IF EXISTS public.visitor_guides;

COMMIT;

NOTIFY pgrst, 'reload schema';
