-- db/tests/migration_272_checks.sql
-- Read-only checks: SELECT assertions only.
-- Must not modify any data.
-- Verifies migration 272 widened the organizer_ai_proposals status CHECK correctly and
-- that no column written by the organizer-ai code paths is missing from the table.

-- 1. The CHECK constraint now allows exactly the six statuses the code assigns.
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.organizer_ai_proposals'::regclass
  AND conname = 'organizer_ai_proposals_status_check';
-- Expected definition: CHECK (status = ANY (ARRAY['pending'::text, 'confirmed'::text,
-- 'rejected'::text, 'expired'::text, 'executing'::text, 'failed'::text]))

-- 2. No row currently violates the widened CHECK (sanity: every existing status value is
--    one of the six; an empty result set is the pass condition).
SELECT id, status
FROM public.organizer_ai_proposals
WHERE status NOT IN ('pending', 'confirmed', 'rejected', 'expired', 'executing', 'failed');

-- 3. Every column the code writes on this table actually exists (column-name audit;
--    cross-check this list by hand against lib/actions/organizer-ai.ts and
--    lib/ai/organizer-tools.ts whenever either file changes which columns it writes).
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'organizer_ai_proposals'
  AND column_name IN (
    'id', 'tenant_id', 'user_id', 'conversation_id', 'action_type', 'title', 'description',
    'parameters', 'required_role', 'status', 'expires_at', 'created_at', 'confirmed_at',
    'rejected_at', 'executed_by_user_id', 'execution_result'
  )
ORDER BY column_name;
-- Expected: all 16 names returned (one row each).

-- 4. No proposal is permanently stuck in 'executing' from before this migration applied
--    (would indicate a crash mid-confirm under the OLD check-violation bug, now unrecoverable
--    without a new proposal — informational only, not a failure condition by itself).
SELECT id, tenant_id, action_type, status, created_at
FROM public.organizer_ai_proposals
WHERE status = 'executing'
ORDER BY created_at DESC;
