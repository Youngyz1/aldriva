-- migration_274_ai_kill_switch_and_rate_limits.sql
--
-- Commit 14a: database-backed AI kill switch (lib/ai/kill-switch.ts) and a
-- new dual-bucket rate limiter RPC (lib/ai/ai-rate-limit.ts) for the
-- Organizer AI Assistant's chat/confirm flows.
--
-- WRITTEN BUT NOT APPLIED to any environment. No database tool was used to
-- run any statement in this file.
--
-- Independence: self-contained. Does not depend on migration_276 (function
-- grant hardening) having been applied first, and does not depend on
-- migration_273 (a different branch's marketing-comms work; not present on
-- this branch) at all. Safe to apply before or after 276.
--
-- Idempotency: every statement uses IF NOT EXISTS / CREATE OR REPLACE /
-- unconditional REVOKE+GRANT, so running this file twice is a no-op the
-- second time -- it never resets an existing switch row or any rate_limits
-- counter row.
--
-- Existing-object-with-a-different-shape handling: ai_kill_switches is a
-- brand-new name (grepped across db/, supabase/migrations/, and every git
-- ref before writing this file -- zero existing references anywhere), so
-- the realistic risk is only a PARTIAL previous run of THIS file, not an
-- unrelated collision. The DO block immediately below defends against both
-- by checking the live column shape before touching anything, and refusing
-- to proceed (not silently guessing) if a table with this name exists but
-- is missing either expected column.

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'ai_kill_switches' AND c.relkind = 'r'
  ) AND NOT (
    EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'ai_kill_switches' AND column_name = 'organizer_id'
    )
    AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'ai_kill_switches' AND column_name = 'mode'
    )
  ) THEN
    RAISE EXCEPTION 'migration_274: public.ai_kill_switches already exists but is missing an expected column (organizer_id or mode) -- refusing to proceed against an incompatible existing object. Resolve manually before re-running this migration.';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.ai_kill_switches (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL = global (applies to every organizer). A non-null value scopes the
  -- row to exactly that organizer.
  organizer_id  uuid        NULL REFERENCES public.organizers(id) ON DELETE CASCADE,
  -- A row's mere existence means that mode is ON for its scope -- there is
  -- no separate boolean column, consistent with "a row means on."
  mode          text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_kill_switches_mode_check CHECK (mode IN ('writes', 'all'))
);

-- At most one row per non-null organizer_id (a plain UNIQUE index on
-- organizer_id would already enforce this on its own, since Postgres never
-- treats two NULLs as a duplicate under a unique index -- the WHERE clause
-- here is belt-and-suspenders documentation of that specific intent, not
-- strictly required for this half).
CREATE UNIQUE INDEX IF NOT EXISTS ai_kill_switches_organizer_unique_idx
  ON public.ai_kill_switches (organizer_id)
  WHERE organizer_id IS NOT NULL;

-- At most one GLOBAL row (organizer_id IS NULL). A unique index on a
-- constant expression, filtered to only the NULL-organizer rows, is the
-- standard Postgres idiom for "at most one row matching a condition" --
-- every qualifying row evaluates the indexed expression to the same value,
-- so a second one collides.
CREATE UNIQUE INDEX IF NOT EXISTS ai_kill_switches_global_unique_idx
  ON public.ai_kill_switches ((true))
  WHERE organizer_id IS NULL;

CREATE INDEX IF NOT EXISTS ai_kill_switches_organizer_id_idx
  ON public.ai_kill_switches (organizer_id);

ALTER TABLE public.ai_kill_switches ENABLE ROW LEVEL SECURITY;

-- No policies for any role. Combined with the REVOKE/GRANT below, anon and
-- authenticated have no table-level privilege at all (so RLS is moot for
-- them), and service_role is the only role with any grant -- it reaches
-- this table directly via the admin client's own RLS bypass (the same
-- service-role-bypasses-RLS behavior every other admin-client table read in
-- this codebase already relies on; see lib/supabase-admin.ts), the same way
-- lib/ai/kill-switch.ts's getKillSwitchState() reads it with no wrapper
-- function needed (no atomicity requirement for a pure read, unlike
-- check_rate_limit/check_ai_dual_rate_limit below, which need one).
REVOKE ALL ON TABLE public.ai_kill_switches FROM PUBLIC;
REVOKE ALL ON TABLE public.ai_kill_switches FROM anon, authenticated;
-- REVOKE ALL on service_role too, THEN grant back only what the app needs --
-- symmetric with the anon/authenticated revokes above, so no default/implicit
-- grant can quietly carry over. SELECT only: lib/ai/kill-switch.ts's two read
-- queries are the only application code path that ever touches this table.
-- Switches are toggled by a human operator connected as the table OWNER via
-- the Supabase SQL editor (db/tests/migration_274_ai_kill_switch_on_off.sql),
-- not through the app's service-role connection -- the owner role bypasses
-- GRANT/REVOKE entirely, so service_role never needs INSERT/UPDATE/DELETE
-- here at all.
REVOKE ALL ON TABLE public.ai_kill_switches FROM service_role;
GRANT SELECT ON TABLE public.ai_kill_switches TO service_role;

-- ---------------------------------------------------------------------------
-- Dual-bucket rate limiter RPC. Shares the EXISTING rate_limits table
-- (migration_54) -- same bucket_key/window_start/request_count columns,
-- same PRIMARY KEY -- rather than creating a second table. Not a
-- replacement for check_rate_limit: that function is untouched (not even
-- re-created) by this migration, and continues to serve every other
-- existing caller exactly as before.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.check_ai_dual_rate_limit(
  p_user_bucket_key     text,
  p_user_limit          integer,
  p_user_window_seconds integer,
  p_org_bucket_key      text,
  p_org_limit           integer,
  p_org_window_seconds  integer
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now               timestamptz;
  v_user_window_start timestamptz;
  v_org_window_start  timestamptz;
  v_user_count        integer;
  v_org_count          integer;
BEGIN
  IF p_user_bucket_key IS NULL OR p_user_bucket_key = ''
     OR p_org_bucket_key IS NULL OR p_org_bucket_key = ''
     OR p_user_limit IS NULL OR p_user_limit <= 0
     OR p_user_window_seconds IS NULL OR p_user_window_seconds <= 0
     OR p_org_limit IS NULL OR p_org_limit <= 0
     OR p_org_window_seconds IS NULL OR p_org_window_seconds <= 0
  THEN
    RAISE EXCEPTION 'invalid rate limit parameters';
  END IF;

  -- Fixed, global lock-acquisition order: namespace 101 (user) ALWAYS
  -- before namespace 102 (organizer), on EVERY call, regardless of which
  -- specific bucket keys are involved. This -- not a hash of the pair -- is
  -- what makes concurrent calls deadlock-free: two calls that share a user
  -- bucket, an org bucket, both, or neither can never form a wait cycle,
  -- because every call takes namespace 101 then namespace 102.
  -- Namespace choice: migration_216_reservation_booking_schema.sql already
  -- uses the two-integer pg_advisory_xact_lock(int,int) form with fixed
  -- namespaces 0, 1, and 2 for its own (unrelated) reservation lock domain
  -- (checked via `grep -rn "pg_advisory_xact_lock" db/ supabase/` before
  -- picking these numbers) -- 101/102 were chosen specifically to not
  -- collide with that existing usage. Every other pg_advisory_xact_lock
  -- call in this codebase uses the single-bigint-argument form (hashtext(x)
  -- alone), which is a completely separate Postgres lock key space from the
  -- two-int4 form used here and by migration_216 -- no collision risk there
  -- regardless of which small integers are chosen.
  PERFORM pg_advisory_xact_lock(101, hashtext(p_user_bucket_key));
  PERFORM pg_advisory_xact_lock(102, hashtext(p_org_bucket_key));

  -- clock_timestamp(), not now(): now()/current_timestamp are frozen at
  -- transaction start, which would be stale here specifically because this
  -- call can block on either advisory lock above before doing any real
  -- work -- a call that waited behind contention must compute its window
  -- against the time it actually got to run.
  v_now := clock_timestamp();

  -- Fixed-window boundaries, not a sliding window (same tradeoff migration_54's
  -- check_rate_limit already documents and accepts).
  --   - The user bucket's 60-second window resets on each minute boundary.
  --   - The organizer bucket's 86400-second window resets at exactly 00:00
  --     UTC, because Postgres epoch seconds are measured from
  --     1970-01-01T00:00:00 UTC, so flooring by a whole 86400-second
  --     interval always lands on a UTC midnight boundary, every day.
  --   - Consequence: a caller active right around either boundary (a burst
  --     just before the window rolls over, another just after) can be
  --     allowed up to roughly 2x the nominal limit across that instant in
  --     real wall-clock time, for the same reason check_rate_limit already
  --     accepts this for its own callers -- not fixed here, by design.
  v_user_window_start := to_timestamp(floor(extract(epoch FROM v_now) / p_user_window_seconds) * p_user_window_seconds);
  v_org_window_start  := to_timestamp(floor(extract(epoch FROM v_now) / p_org_window_seconds)  * p_org_window_seconds);

  SELECT request_count INTO v_user_count FROM public.rate_limits
    WHERE bucket_key = p_user_bucket_key AND window_start = v_user_window_start;
  SELECT request_count INTO v_org_count FROM public.rate_limits
    WHERE bucket_key = p_org_bucket_key AND window_start = v_org_window_start;
  v_user_count := coalesce(v_user_count, 0);
  v_org_count  := coalesce(v_org_count, 0);

  IF v_user_count >= p_user_limit OR v_org_count >= p_org_limit THEN
    -- Denied: no INSERT below is ever reached on this path -- a rejected
    -- request consumes no quota in either bucket.
    RETURN jsonb_build_object(
      'allowed', false,
      'user_count', v_user_count,
      'org_count', v_org_count
    );
  END IF;

  INSERT INTO public.rate_limits (bucket_key, window_start, request_count)
    VALUES (p_user_bucket_key, v_user_window_start, 1)
    ON CONFLICT (bucket_key, window_start)
    DO UPDATE SET request_count = public.rate_limits.request_count + 1;
  INSERT INTO public.rate_limits (bucket_key, window_start, request_count)
    VALUES (p_org_bucket_key, v_org_window_start, 1)
    ON CONFLICT (bucket_key, window_start)
    DO UPDATE SET request_count = public.rate_limits.request_count + 1;

  -- Opportunistic cleanup, 48 hours -- deliberately a DIFFERENT threshold
  -- and a SEPARATE sweep from check_rate_limit's own 24-hour cleanup (never
  -- shared logic): rows this function writes must not depend solely on an
  -- unrelated function's 1% chance ever firing. Harmless overlap: either
  -- sweep's WHERE clause matches old rows regardless of which function
  -- wrote them, since it only filters on window_start.
  IF random() < 0.01 THEN
    DELETE FROM public.rate_limits WHERE window_start < v_now - interval '48 hours';
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'user_count', v_user_count + 1,
    'org_count', v_org_count + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_ai_dual_rate_limit(text, integer, integer, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_ai_dual_rate_limit(text, integer, integer, text, integer, integer) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_ai_dual_rate_limit(text, integer, integer, text, integer, integer) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
