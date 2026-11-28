-- db/tests/migration_274_behavior_proof.sql
--
-- Behavioral proof for migration_274, as a single DO block that ALWAYS ends
-- by raising an exception carrying every check's result -- so every change
-- it makes (rate_limits rows, ai_kill_switches rows, role switches) is rolled
-- back regardless of outcome. WRITTEN BUT NOT RUN against any environment.
--
-- Uses only throwaway bucket keys (prefixed proof1_/proof2_/.../proof7_,
-- never a real chat_/confirm_ key) and long windows (90000s, well over the
-- 86400s org window used in production) so this can never collide with real
-- traffic's counters even if it were ever run against a live database.
--
-- Precondition for the role-switching checks (section 7): the connecting
-- role must already have been granted membership in service_role, anon, and
-- authenticated (true for the Postgres owner/superuser role on a Supabase
-- project) -- SET ROLE requires that membership or it raises its own
-- permission error, which would itself show up as a failed check below
-- rather than a silent skip.
--
-- Collision safety (the "must not depend on or delete existing switch rows"
-- requirement): section 6 (the on/off file's two ON CONFLICT upsert forms)
-- is the only part of this proof that could touch a real ai_kill_switches
-- row. The GLOBAL half checks for a pre-existing global row before touching
-- it. The ORGANIZER half cannot just pick a random UUID -- organizer_id is
-- a foreign key into public.organizers -- so it instead SELECTs a real
-- organizer that does not already have a switch row; if none exists, that
-- half is skipped entirely (one check recorded, ok = false) rather than
-- inserting a NULL/fabricated id or touching an organizer that already has
-- a row.

DO $$
DECLARE
  v_results        jsonb := '[]'::jsonb;
  v_now_label       text;
  v_allowed1        jsonb;
  v_allowed2        jsonb;
  v_denied3         jsonb;
  v_user_count_after integer;
  v_org_count_after  integer;
  v_org_shared_key   text := 'proof2_org:shared-' || gen_random_uuid()::text;
  v_user_a_key       text := 'proof2_user_a:' || gen_random_uuid()::text;
  v_user_b_key       text := 'proof2_user_b:' || gen_random_uuid()::text;
  v_user_shared_key  text := 'proof3_user:shared-' || gen_random_uuid()::text;
  v_org_x_key        text := 'proof3_org_x:' || gen_random_uuid()::text;
  v_org_y_key        text := 'proof3_org_y:' || gen_random_uuid()::text;
  v_throwaway_org    uuid; -- no default: populated by a live SELECT before the organizer tests, never a fabricated/random id
  v_global_exists    boolean;
  v_ok               boolean;
  v_caught           boolean;
BEGIN
  ------------------------------------------------------------------------
  -- 1 & 2. Allowed up to the limit, next denied, denial increments neither
  ------------------------------------------------------------------------
  DECLARE
    v_key_u text := 'proof1_user:' || gen_random_uuid()::text;
    v_key_o text := 'proof1_org:' || gen_random_uuid()::text;
  BEGIN
    v_allowed1 := check_ai_dual_rate_limit(v_key_u, 2, 90000, v_key_o, 2, 90000);
    v_allowed2 := check_ai_dual_rate_limit(v_key_u, 2, 90000, v_key_o, 2, 90000);
    v_denied3  := check_ai_dual_rate_limit(v_key_u, 2, 90000, v_key_o, 2, 90000);

    v_ok := (v_allowed1->>'allowed')::boolean = true
        AND (v_allowed2->>'allowed')::boolean = true
        AND (v_denied3->>'allowed')::boolean = false;
    v_results := v_results || jsonb_build_object(
      'check', 'allowed_up_to_limit_then_denied', 'ok', v_ok,
      'detail', jsonb_build_object('call1', v_allowed1, 'call2', v_allowed2, 'call3', v_denied3)
    );

    SELECT request_count INTO v_user_count_after FROM rate_limits
      WHERE bucket_key = v_key_u ORDER BY window_start DESC LIMIT 1;
    SELECT request_count INTO v_org_count_after FROM rate_limits
      WHERE bucket_key = v_key_o ORDER BY window_start DESC LIMIT 1;
    v_ok := v_user_count_after = 2 AND v_org_count_after = 2;
    v_results := v_results || jsonb_build_object(
      'check', 'denial_increments_neither_bucket', 'ok', v_ok,
      'detail', jsonb_build_object('user_count', v_user_count_after, 'org_count', v_org_count_after)
    );
  END;

  ------------------------------------------------------------------------
  -- 3. Two different users share one organizer limit
  ------------------------------------------------------------------------
  DECLARE
    v_a jsonb; v_b jsonb; v_a2 jsonb;
  BEGIN
    v_a  := check_ai_dual_rate_limit(v_user_a_key, 1000, 90000, v_org_shared_key, 2, 90000);
    v_b  := check_ai_dual_rate_limit(v_user_b_key, 1000, 90000, v_org_shared_key, 2, 90000);
    v_a2 := check_ai_dual_rate_limit(v_user_a_key, 1000, 90000, v_org_shared_key, 2, 90000);
    v_ok := (v_a->>'allowed')::boolean = true
        AND (v_b->>'allowed')::boolean = true
        AND (v_a2->>'allowed')::boolean = false;
    v_results := v_results || jsonb_build_object(
      'check', 'two_users_share_org_limit', 'ok', v_ok,
      'detail', jsonb_build_object('user_a_call1', v_a, 'user_b_call1', v_b, 'user_a_call2', v_a2)
    );
  END;

  ------------------------------------------------------------------------
  -- 4. One user across two organizers shares one user limit
  ------------------------------------------------------------------------
  DECLARE
    v_x jsonb; v_y jsonb; v_x2 jsonb;
  BEGIN
    v_x  := check_ai_dual_rate_limit(v_user_shared_key, 2, 90000, v_org_x_key, 1000, 90000);
    v_y  := check_ai_dual_rate_limit(v_user_shared_key, 2, 90000, v_org_y_key, 1000, 90000);
    v_x2 := check_ai_dual_rate_limit(v_user_shared_key, 2, 90000, v_org_x_key, 1000, 90000);
    v_ok := (v_x->>'allowed')::boolean = true
        AND (v_y->>'allowed')::boolean = true
        AND (v_x2->>'allowed')::boolean = false;
    v_results := v_results || jsonb_build_object(
      'check', 'one_user_across_two_orgs_shares_user_limit', 'ok', v_ok,
      'detail', jsonb_build_object('org_x_call1', v_x, 'org_y_call1', v_y, 'org_x_call2', v_x2)
    );
  END;

  ------------------------------------------------------------------------
  -- 5. NULL / empty / zero inputs rejected (RAISE EXCEPTION caught)
  ------------------------------------------------------------------------
  FOR v_now_label IN SELECT unnest(ARRAY[
    'null_user_key', 'empty_user_key', 'zero_user_limit', 'zero_user_window',
    'null_user_limit', 'null_user_window',
    'null_org_key', 'empty_org_key', 'zero_org_limit', 'zero_org_window',
    'null_org_limit', 'null_org_window'
  ])
  LOOP
    v_caught := false;
    BEGIN
      CASE v_now_label
        WHEN 'null_user_key'     THEN PERFORM check_ai_dual_rate_limit(NULL, 1, 90000, 'proof5_org:x', 1, 90000);
        WHEN 'empty_user_key'    THEN PERFORM check_ai_dual_rate_limit('', 1, 90000, 'proof5_org:x', 1, 90000);
        WHEN 'zero_user_limit'   THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', 0, 90000, 'proof5_org:x', 1, 90000);
        WHEN 'zero_user_window'  THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', 1, 0, 'proof5_org:x', 1, 90000);
        WHEN 'null_user_limit'   THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', NULL, 90000, 'proof5_org:x', 1, 90000);
        WHEN 'null_user_window'  THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', 1, NULL, 'proof5_org:x', 1, 90000);
        WHEN 'null_org_key'      THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', 1, 90000, NULL, 1, 90000);
        WHEN 'empty_org_key'     THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', 1, 90000, '', 1, 90000);
        WHEN 'zero_org_limit'    THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', 1, 90000, 'proof5_org:x', 0, 90000);
        WHEN 'zero_org_window'   THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', 1, 90000, 'proof5_org:x', 1, 0);
        WHEN 'null_org_limit'    THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', 1, 90000, 'proof5_org:x', NULL, 90000);
        WHEN 'null_org_window'   THEN PERFORM check_ai_dual_rate_limit('proof5_user:x', 1, 90000, 'proof5_org:x', 1, NULL);
      END CASE;
    EXCEPTION WHEN OTHERS THEN
      -- A rejection only counts if it is THIS function's own validation guard,
      -- not some other unrelated error (e.g. a connection issue) that happens
      -- to also raise inside the same block.
      v_caught := (SQLERRM = 'invalid rate limit parameters');
    END;
    v_results := v_results || jsonb_build_object(
      'check', 'rejected_' || v_now_label, 'ok', v_caught
    );
  END LOOP;

  ------------------------------------------------------------------------
  -- 6. Duplicate global/organizer switch rows rejected by the unique indexes;
  --    both ON CONFLICT upsert forms from the on/off reference file work.
  --    Collision-safe: checks for a pre-existing row first and skips rather
  --    than touching one that already exists.
  ------------------------------------------------------------------------
  SELECT EXISTS (SELECT 1 FROM ai_kill_switches WHERE organizer_id IS NULL) INTO v_global_exists;

  IF v_global_exists THEN
    v_results := v_results || jsonb_build_object(
      'check', 'global_upsert_and_duplicate_rejection', 'ok', NULL,
      'detail', 'WOULD COLLIDE, SKIPPED -- a global switch row already exists'
    );
  ELSE
    INSERT INTO ai_kill_switches (organizer_id, mode) VALUES (NULL, 'writes');
    -- Idempotent upsert form from the on/off reference file:
    INSERT INTO ai_kill_switches (organizer_id, mode) VALUES (NULL, 'all')
      ON CONFLICT ((true)) WHERE organizer_id IS NULL
      DO UPDATE SET mode = 'all', updated_at = now();
    SELECT mode = 'all' INTO v_ok FROM ai_kill_switches WHERE organizer_id IS NULL;
    v_results := v_results || jsonb_build_object('check', 'global_upsert_form_works', 'ok', v_ok);

    v_caught := false;
    BEGIN
      INSERT INTO ai_kill_switches (organizer_id, mode) VALUES (NULL, 'writes');
    EXCEPTION WHEN unique_violation THEN
      v_caught := true;
    END;
    v_results := v_results || jsonb_build_object('check', 'duplicate_global_row_rejected', 'ok', v_caught);
  END IF;

  -- organizer_id is a foreign key into public.organizers -- a random/fabricated
  -- UUID would fail that constraint, not prove anything about the unique
  -- indexes. Find a real organizer that does NOT already have a switch row.
  SELECT o.id INTO v_throwaway_org FROM public.organizers o
    WHERE NOT EXISTS (SELECT 1 FROM public.ai_kill_switches k WHERE k.organizer_id = o.id)
    LIMIT 1;

  IF v_throwaway_org IS NULL THEN
    v_results := v_results || jsonb_build_object(
      'check', 'organizer_upsert_and_duplicate_rejection', 'ok', false,
      'detail', 'SKIPPED -- no organizer without an existing switch row was found; never inserting a NULL/fabricated organizer_id'
    );
  ELSE
    INSERT INTO ai_kill_switches (organizer_id, mode) VALUES (v_throwaway_org, 'writes');
    INSERT INTO ai_kill_switches (organizer_id, mode) VALUES (v_throwaway_org, 'all')
      ON CONFLICT (organizer_id) WHERE organizer_id IS NOT NULL
      DO UPDATE SET mode = 'all', updated_at = now();
    SELECT mode = 'all' INTO v_ok FROM ai_kill_switches WHERE organizer_id = v_throwaway_org;
    v_results := v_results || jsonb_build_object('check', 'organizer_upsert_form_works', 'ok', v_ok);

    v_caught := false;
    BEGIN
      INSERT INTO ai_kill_switches (organizer_id, mode) VALUES (v_throwaway_org, 'writes');
    EXCEPTION WHEN unique_violation THEN
      v_caught := true;
    END;
    v_results := v_results || jsonb_build_object('check', 'duplicate_organizer_row_rejected', 'ok', v_caught);
  END IF;

  ------------------------------------------------------------------------
  -- 7. service_role can EXECUTE + SELECT but not write; anon/authenticated
  --    can do neither.
  ------------------------------------------------------------------------
  SET LOCAL ROLE service_role;
  v_caught := false;
  BEGIN
    PERFORM check_ai_dual_rate_limit('proof7_user:service', 1, 90000, 'proof7_org:service', 1, 90000);
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  v_results := v_results || jsonb_build_object('check', 'service_role_can_execute', 'ok', NOT v_caught);

  v_caught := false;
  BEGIN
    PERFORM 1 FROM ai_kill_switches LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  v_results := v_results || jsonb_build_object('check', 'service_role_can_select_switches', 'ok', NOT v_caught);

  v_caught := false;
  BEGIN
    INSERT INTO ai_kill_switches (organizer_id, mode) VALUES (gen_random_uuid(), 'writes');
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  v_results := v_results || jsonb_build_object('check', 'service_role_cannot_change_switches', 'ok', v_caught);
  RESET ROLE;

  SET LOCAL ROLE anon;
  v_caught := false;
  BEGIN
    PERFORM 1 FROM ai_kill_switches LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  v_results := v_results || jsonb_build_object('check', 'anon_cannot_select_switches', 'ok', v_caught);

  v_caught := false;
  BEGIN
    PERFORM check_ai_dual_rate_limit('proof7_user:anon', 1, 90000, 'proof7_org:anon', 1, 90000);
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  v_results := v_results || jsonb_build_object('check', 'anon_cannot_execute', 'ok', v_caught);
  RESET ROLE;

  SET LOCAL ROLE authenticated;
  v_caught := false;
  BEGIN
    PERFORM 1 FROM ai_kill_switches LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  v_results := v_results || jsonb_build_object('check', 'authenticated_cannot_select_switches', 'ok', v_caught);

  v_caught := false;
  BEGIN
    PERFORM check_ai_dual_rate_limit('proof7_user:authenticated', 1, 90000, 'proof7_org:authenticated', 1, 90000);
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  v_results := v_results || jsonb_build_object('check', 'authenticated_cannot_execute', 'ok', v_caught);
  RESET ROLE;

  ------------------------------------------------------------------------
  -- Always roll back: carry every result (and a summary count) in the
  -- exception message.
  ------------------------------------------------------------------------
  RAISE EXCEPTION 'migration_274 behavior proof (rolled back): total=% not_passed=% results=%',
    jsonb_array_length(v_results),
    (SELECT count(*) FROM jsonb_array_elements(v_results) e
      WHERE (e->>'ok') IS DISTINCT FROM 'true'),
    v_results::text;
END;
$$;
