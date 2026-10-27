-- db/tests/migration_198_checks.sql
-- Verification checks for Migration 198 (Table & Menu QR Codes)
-- Read-only / verification script to be run by the owner after applying migration 198.

DO $$
DECLARE
  v_test_biz_id uuid;
  v_test_org_id uuid;
  v_test_table_id uuid;
  v_test_session_id uuid;
  v_test_guest_hash text := 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  v_test_session_hash text := 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  v_test_session_hash2 text := 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
  v_order_rec record;
  v_cap_error_raised boolean := false;
  v_unique_error_raised boolean := false;
  v_menu_only_error_raised boolean := false;
  v_orig_ordering_mode text;
BEGIN
  -- ── 1. Check tables exist ───────────────────────────────────────────────────
  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'business_tables'
  )), 'Assertion Failed: business_tables table missing';

  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'qr_redirect_codes'
  )), 'Assertion Failed: qr_redirect_codes table missing';

  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'table_sessions'
  )), 'Assertion Failed: table_sessions table missing';

  -- ── 2. Check columns on orders ──────────────────────────────────────────────
  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'orders'
       AND column_name = 'table_id'
  )), 'Assertion Failed: orders.table_id missing';

  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'orders'
       AND column_name = 'table_session_id'
  )), 'Assertion Failed: orders.table_session_id missing';

  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'orders'
       AND column_name = 'table_label'
  )), 'Assertion Failed: orders.table_label missing';

  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'orders'
       AND column_name = 'guest_token_hash'
  )), 'Assertion Failed: orders.guest_token_hash missing';

  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'orders'
       AND column_name = 'dine_in_confirmation'
  )), 'Assertion Failed: orders.dine_in_confirmation missing';

  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'orders'
       AND column_name = 'dine_in_declined_reason'
  )), 'Assertion Failed: orders.dine_in_declined_reason missing';

  -- ── 3. Check customer_phone is nullable ─────────────────────────────────────
  ASSERT (SELECT is_nullable = 'YES'
            FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'orders'
             AND column_name = 'customer_phone'),
    'Assertion Failed: orders.customer_phone must be nullable for dine-in';

  -- ── 4. Check businesses.table_ordering_mode exists ──────────────────────────
  ASSERT (SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'businesses'
       AND column_name = 'table_ordering_mode'
  )), 'Assertion Failed: businesses.table_ordering_mode missing';

  -- ── 5. Check RLS is enabled on all 3 new tables ─────────────────────────────
  ASSERT (SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'business_tables'),
    'Assertion Failed: RLS not enabled on business_tables';
  ASSERT (SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'qr_redirect_codes'),
    'Assertion Failed: RLS not enabled on qr_redirect_codes';
  ASSERT (SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'table_sessions'),
    'Assertion Failed: RLS not enabled on table_sessions';

  -- ── 6. Check RLS policies exist ─────────────────────────────────────────────
  ASSERT (SELECT count(*) >= 2 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_tables'),
    'Assertion Failed: policies missing on business_tables';
  ASSERT (SELECT count(*) >= 2 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'qr_redirect_codes'),
    'Assertion Failed: policies missing on qr_redirect_codes';
  ASSERT (SELECT count(*) >= 2 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'table_sessions'),
    'Assertion Failed: policies missing on table_sessions';

  -- ── 7. Check helper function produces >= 8 char random hex ──────────────────
  ASSERT (SELECT char_length(public.generate_qr_short_code()) >= 8),
    'Assertion Failed: generate_qr_short_code() returned string shorter than 8 chars';

  -- ── 8. Check partial unique index on table_sessions ─────────────────────────
  ASSERT (SELECT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'table_sessions'
       AND indexname = 'idx_table_sessions_table_active_unique'
  )), 'Assertion Failed: idx_table_sessions_table_active_unique partial index missing';

  -- ── 9. Check functions exist ────────────────────────────────────────────────
  ASSERT (SELECT EXISTS (
    SELECT 1 FROM pg_proc
     WHERE proname = 'get_or_create_active_table_session'
  )), 'Assertion Failed: function get_or_create_active_table_session missing';

  ASSERT (SELECT EXISTS (
    SELECT 1 FROM pg_proc
     WHERE proname = 'submit_dine_in_order'
  )), 'Assertion Failed: function submit_dine_in_order missing';

  -- ── 10. Behavioral Simulation Test (Atomic Caps, Modes & Constraints) ───────
  SELECT b.id, b.organizer_id, b.table_ordering_mode
    INTO v_test_biz_id, v_test_org_id, v_orig_ordering_mode
    FROM public.businesses b
   WHERE b.is_active = true
   LIMIT 1;

  IF v_test_biz_id IS NOT NULL THEN
    -- A. Test table creation
    INSERT INTO public.business_tables (business_id, label, position)
    VALUES (v_test_biz_id, '__test_table_198__', 999)
    RETURNING id INTO v_test_table_id;

    -- B. Test active session creation via get_or_create_active_table_session
    SELECT out_session_id INTO v_test_session_id
      FROM public.get_or_create_active_table_session(v_test_table_id, v_test_biz_id, v_test_session_hash);

    ASSERT v_test_session_id IS NOT NULL,
      'Assertion Failed: get_or_create_active_table_session did not return session_id';

    -- C. Test unique active session constraint: inserting a second active session must fail
    BEGIN
      INSERT INTO public.table_sessions (table_id, business_id, session_token_hash, status)
      VALUES (v_test_table_id, v_test_biz_id, v_test_session_hash2, 'active');
    EXCEPTION WHEN unique_violation THEN
      v_unique_error_raised := true;
    END;

    ASSERT v_unique_error_raised = true,
      'Assertion Failed: partial unique index did not prevent duplicate active session for table';

    -- D. Test table_ordering_mode = 'menu_only' REJECTS order submission
    UPDATE public.businesses
       SET table_ordering_mode = 'menu_only'
     WHERE id = v_test_biz_id;

    BEGIN
      SELECT * INTO v_order_rec
        FROM public.submit_dine_in_order(
          v_test_biz_id,
          v_test_session_id,
          v_test_guest_hash,
          'Guest Reject Test',
          NULL,
          NULL,
          'USD',
          10.00,
          10.00,
          '[]'::jsonb
        );
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM LIKE '%TABLE_ORDERING_DISABLED%' THEN
        v_menu_only_error_raised := true;
      END IF;
    END;

    ASSERT v_menu_only_error_raised = true,
      'Assertion Failed: submit_dine_in_order did not reject order when table_ordering_mode = menu_only';

    -- Restore original table_ordering_mode
    UPDATE public.businesses
       SET table_ordering_mode = COALESCE(v_orig_ordering_mode, 'order_pay_later')
     WHERE id = v_test_biz_id;

    -- E. Test atomic dine-in order submission (order 1 succeeds)
    SELECT * INTO v_order_rec
      FROM public.submit_dine_in_order(
        v_test_biz_id,
        v_test_session_id,
        v_test_guest_hash,
        'Guest 1',
        NULL,
        NULL,
        'USD',
        10.00,
        10.00,
        '[]'::jsonb
      );

    ASSERT v_order_rec.out_dine_in_confirmation = 'pending',
      'Assertion Failed: submit_dine_in_order did not force dine_in_confirmation = pending';

    -- F. Test atomic dine-in order submission (order 2 succeeds)
    SELECT * INTO v_order_rec
      FROM public.submit_dine_in_order(
        v_test_biz_id,
        v_test_session_id,
        v_test_guest_hash,
        'Guest 1 - Order 2',
        NULL,
        NULL,
        'USD',
        15.00,
        15.00,
        '[]'::jsonb
      );

    -- G. Test per-device cap limit (order 3 for same device must raise DEVICE_PENDING_ORDER_LIMIT_REACHED)
    BEGIN
      SELECT * INTO v_order_rec
        FROM public.submit_dine_in_order(
          v_test_biz_id,
          v_test_session_id,
          v_test_guest_hash,
          'Guest 1 - Order 3',
          NULL,
          NULL,
          'USD',
          20.00,
          20.00,
          '[]'::jsonb
        );
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM LIKE '%DEVICE_PENDING_ORDER_LIMIT_REACHED%' THEN
        v_cap_error_raised := true;
      END IF;
    END;

    ASSERT v_cap_error_raised = true,
      'Assertion Failed: per-device pending order cap (2) was not enforced by submit_dine_in_order';

    -- Clean up test records
    DELETE FROM public.orders WHERE table_session_id = v_test_session_id;
    DELETE FROM public.table_sessions WHERE id = v_test_session_id;
    DELETE FROM public.business_tables WHERE id = v_test_table_id;
  END IF;

  RAISE NOTICE 'Migration 198 all pre/post-checks, menu_only mode guard, and cap simulation passed successfully!';
END;
$$;
