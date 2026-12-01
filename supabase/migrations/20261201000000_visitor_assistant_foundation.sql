-- migration_292_visitor_assistant_foundation.sql
--
-- Visitor Assistant Commit 2 foundation:
--   1. public.visitor_guides (EN/FR guides, draft/published, FTS tsvector)
--   2. public.visitor_assistant_sessions (hashed session id, 30-min / 30-msg cap)
--   3. public.visitor_assistant_daily_usage (UTC daily global model-call counter)
--   4. platform_settings seed: visitor_assistant_enabled = 'false' (starts OFF)
--   5. Atomic, fail-closed RPCs: consume_visitor_session_turn & reserve_visitor_model_call
--
-- WRITTEN BUT NOT APPLIED. No database tool was used to run any statement.

BEGIN;

-- ── 1. public.visitor_guides ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.visitor_guides (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           text        NOT NULL UNIQUE,
  category       text        NOT NULL,
  status         text        NOT NULL DEFAULT 'draft'
                             CHECK (status IN ('draft', 'published')),
  title_en       text        NOT NULL,
  body_en        text        NOT NULL,
  keywords_en    text[]      NOT NULL DEFAULT '{}',
  title_fr       text        NOT NULL,
  body_fr        text        NOT NULL,
  keywords_fr    text[]      NOT NULL DEFAULT '{}',
  search_tsv_en  tsvector    GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title_en, '') || ' ' || coalesce(body_en, ''))
  ) STORED,
  search_tsv_fr  tsvector    GENERATED ALWAYS AS (
    to_tsvector('french', coalesce(title_fr, '') || ' ' || coalesce(body_fr, ''))
  ) STORED,
  sort_order     integer     NOT NULL DEFAULT 0,
  updated_by     uuid        NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  published_at   timestamptz NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS visitor_guides_status_category_idx
  ON public.visitor_guides (status, category, sort_order);

CREATE INDEX IF NOT EXISTS visitor_guides_search_tsv_en_idx
  ON public.visitor_guides USING GIN (search_tsv_en);

CREATE INDEX IF NOT EXISTS visitor_guides_search_tsv_fr_idx
  ON public.visitor_guides USING GIN (search_tsv_fr);

ALTER TABLE public.visitor_guides ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.visitor_guides FROM PUBLIC;
REVOKE ALL ON TABLE public.visitor_guides FROM anon, authenticated;
REVOKE ALL ON TABLE public.visitor_guides FROM service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.visitor_guides TO service_role;

-- ── 2. public.visitor_assistant_sessions ─────────────────────────────────────
-- Stores only a SHA-256 hex digest of the signed visitor session ID.
-- Never stores raw session tokens or client IP addresses.
CREATE TABLE IF NOT EXISTS public.visitor_assistant_sessions (
  session_hash   text        PRIMARY KEY,
  message_count  integer     NOT NULL DEFAULT 0 CHECK (message_count >= 0),
  max_messages   integer     NOT NULL CHECK (max_messages > 0),
  expires_at     timestamptz NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS visitor_assistant_sessions_expires_at_idx
  ON public.visitor_assistant_sessions (expires_at);

ALTER TABLE public.visitor_assistant_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.visitor_assistant_sessions FROM PUBLIC;
REVOKE ALL ON TABLE public.visitor_assistant_sessions FROM anon, authenticated;
REVOKE ALL ON TABLE public.visitor_assistant_sessions FROM service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.visitor_assistant_sessions TO service_role;

-- ── 3. public.visitor_assistant_daily_usage ──────────────────────────────────
-- Global daily model-call counter keyed by UTC calendar date (resets 00:00 UTC).
-- Stores only aggregate daily counts — never IP addresses or tokens.
CREATE TABLE IF NOT EXISTS public.visitor_assistant_daily_usage (
  usage_date  date        PRIMARY KEY,
  call_count  integer     NOT NULL DEFAULT 0 CHECK (call_count >= 0),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.visitor_assistant_daily_usage ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.visitor_assistant_daily_usage FROM PUBLIC;
REVOKE ALL ON TABLE public.visitor_assistant_daily_usage FROM anon, authenticated;
REVOKE ALL ON TABLE public.visitor_assistant_daily_usage FROM service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.visitor_assistant_daily_usage TO service_role;

-- ── 4. Kill switch seed (starts OFF) ─────────────────────────────────────────
INSERT INTO public.platform_settings (key, value)
VALUES ('visitor_assistant_enabled', 'false')
ON CONFLICT (key) DO NOTHING;

-- ── 5. Atomic RPC: consume_visitor_session_turn ──────────────────────────────
-- SECURITY DEFINER + SET search_path = '' because visitor_assistant_sessions has
-- RLS enabled with zero anon/authenticated policies and all privileges revoked
-- from PUBLIC/anon/authenticated. Only service_role is granted EXECUTE.
CREATE OR REPLACE FUNCTION public.consume_visitor_session_turn(
  p_session_hash text,
  p_max_messages integer,
  p_ttl_seconds  integer DEFAULT 1800
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now        timestamptz;
  v_row        public.visitor_assistant_sessions%ROWTYPE;
  v_next_count integer;
  v_expires_at timestamptz;
BEGIN
  IF p_session_hash IS NULL OR length(trim(p_session_hash)) < 32
     OR p_max_messages IS NULL OR p_max_messages <= 0
     OR p_ttl_seconds IS NULL OR p_ttl_seconds <= 0
  THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'invalid_params');
  END IF;

  -- Namespace 103 (distinct from migration_216 [0,1,2] and migration_274 [101,102])
  PERFORM pg_advisory_xact_lock(103, hashtext(p_session_hash));

  v_now := clock_timestamp();

  SELECT * INTO v_row
  FROM public.visitor_assistant_sessions
  WHERE session_hash = p_session_hash;

  IF NOT FOUND THEN
    v_expires_at := v_now + make_interval(secs => LEAST(p_ttl_seconds, 1800));
    INSERT INTO public.visitor_assistant_sessions (
      session_hash, message_count, max_messages, expires_at, created_at, updated_at
    ) VALUES (
      p_session_hash, 1, p_max_messages, v_expires_at, v_now, v_now
    );

    -- Opportunistic cleanup of expired sessions (1 hour past expiry)
    IF random() < 0.02 THEN
      DELETE FROM public.visitor_assistant_sessions
      WHERE expires_at < v_now - interval '1 hour';
    END IF;

    RETURN jsonb_build_object(
      'allowed', true,
      'count', 1,
      'remaining', p_max_messages - 1,
      'expires_at', v_expires_at
    );
  END IF;

  IF v_row.expires_at <= v_now THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'expired',
      'count', v_row.message_count
    );
  END IF;

  IF v_row.message_count >= LEAST(p_max_messages, v_row.max_messages) THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'limit_reached',
      'count', v_row.message_count
    );
  END IF;

  UPDATE public.visitor_assistant_sessions
  SET message_count = message_count + 1,
      updated_at    = v_now
  WHERE session_hash = p_session_hash
  RETURNING message_count INTO v_next_count;

  RETURN jsonb_build_object(
    'allowed', true,
    'count', v_next_count,
    'remaining', LEAST(p_max_messages, v_row.max_messages) - v_next_count,
    'expires_at', v_row.expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_visitor_session_turn(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_visitor_session_turn(text, integer, integer) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_visitor_session_turn(text, integer, integer) TO service_role;

-- ── 6. Atomic RPC: reserve_visitor_model_call ────────────────────────────────
-- SECURITY DEFINER + SET search_path = '' because visitor_assistant_daily_usage
-- has RLS enabled with zero anon/authenticated policies. Resets at 00:00 UTC.
CREATE OR REPLACE FUNCTION public.reserve_visitor_model_call(
  p_daily_cap integer
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now   timestamptz;
  v_day   date;
  v_count integer;
BEGIN
  IF p_daily_cap IS NULL OR p_daily_cap <= 0 THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'invalid_limit');
  END IF;

  v_now := clock_timestamp();
  v_day := (v_now AT TIME ZONE 'UTC')::date;

  -- Namespace 104: serialize global UTC-day reservations atomically
  PERFORM pg_advisory_xact_lock(104, (v_day - date '1970-01-01')::integer);

  SELECT call_count INTO v_count
  FROM public.visitor_assistant_daily_usage
  WHERE usage_date = v_day;

  v_count := coalesce(v_count, 0);

  IF v_count >= p_daily_cap THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'daily_cap_reached',
      'count', v_count,
      'usage_date', v_day
    );
  END IF;

  INSERT INTO public.visitor_assistant_daily_usage (usage_date, call_count, updated_at)
  VALUES (v_day, 1, v_now)
  ON CONFLICT (usage_date)
  DO UPDATE SET call_count = public.visitor_assistant_daily_usage.call_count + 1,
                updated_at = v_now
  RETURNING call_count INTO v_count;

  -- Opportunistic cleanup of daily usage rows older than 90 days
  IF random() < 0.02 THEN
    DELETE FROM public.visitor_assistant_daily_usage
    WHERE usage_date < v_day - 90;
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'count', v_count,
    'remaining', p_daily_cap - v_count,
    'usage_date', v_day
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_visitor_model_call(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reserve_visitor_model_call(integer) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_visitor_model_call(integer) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
