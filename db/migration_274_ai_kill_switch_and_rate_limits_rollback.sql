-- migration_274_ai_kill_switch_and_rate_limits_rollback.sql
--
-- Rollback for migration_274. WRITTEN BUT NOT APPLIED/RUN.
--
-- Drops only what migration_274 created: the ai_kill_switches table (and its
-- indexes, via CASCADE) and the check_ai_dual_rate_limit function. Does NOT
-- drop or alter public.rate_limits or public.check_rate_limit -- both
-- pre-exist migration_274 (migration_54) and are shared/depended on by
-- unrelated, pre-existing callers (lib/rate-limit.ts's checkRateLimit /
-- checkRateLimitFailClosed / enforceRateLimit) that this rollback must never
-- break.

BEGIN;

DROP FUNCTION IF EXISTS public.check_ai_dual_rate_limit(text, integer, integer, text, integer, integer);

DROP TABLE IF EXISTS public.ai_kill_switches CASCADE;

COMMIT;

NOTIFY pgrst, 'reload schema';
