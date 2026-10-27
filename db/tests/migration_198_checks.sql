-- db/tests/migration_198_checks.sql
-- Verification checks for Migration 198 (Table & Menu QR Codes)
-- Read-only / verification script to be run by the owner after applying migration 198.

DO $$
DECLARE
  v_test_count int := 0;
BEGIN
  -- 1. Check tables exist
  ASSERT (SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'business_tables')),
    'Assertion Failed: business_tables table missing';
  ASSERT (SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'qr_redirect_codes')),
    'Assertion Failed: qr_redirect_codes table missing';
  ASSERT (SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'table_sessions')),
    'Assertion Failed: table_sessions table missing';

  -- 2. Check columns on orders
  ASSERT (SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'table_id')),
    'Assertion Failed: orders.table_id missing';
  ASSERT (SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'table_session_id')),
    'Assertion Failed: orders.table_session_id missing';
  ASSERT (SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'table_label')),
    'Assertion Failed: orders.table_label missing';
  ASSERT (SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'dine_in_confirmation')),
    'Assertion Failed: orders.dine_in_confirmation missing';
  ASSERT (SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'dine_in_declined_reason')),
    'Assertion Failed: orders.dine_in_declined_reason missing';

  -- 3. Check customer_phone is nullable
  ASSERT (SELECT is_nullable = 'YES' FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'customer_phone'),
    'Assertion Failed: orders.customer_phone must be nullable for dine-in';

  -- 4. Check businesses.table_ordering_mode exists
  ASSERT (SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'businesses' AND column_name = 'table_ordering_mode')),
    'Assertion Failed: businesses.table_ordering_mode missing';

  -- 5. Check RLS is enabled on all 3 new tables
  ASSERT (SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'business_tables'),
    'Assertion Failed: RLS not enabled on business_tables';
  ASSERT (SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'qr_redirect_codes'),
    'Assertion Failed: RLS not enabled on qr_redirect_codes';
  ASSERT (SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'table_sessions'),
    'Assertion Failed: RLS not enabled on table_sessions';

  -- 6. Check RLS policies exist
  ASSERT (SELECT count(*) >= 2 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_tables'),
    'Assertion Failed: policies missing on business_tables';
  ASSERT (SELECT count(*) >= 2 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'qr_redirect_codes'),
    'Assertion Failed: policies missing on qr_redirect_codes';
  ASSERT (SELECT count(*) >= 2 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'table_sessions'),
    'Assertion Failed: policies missing on table_sessions';

  -- 7. Check helper function produces >= 8 char random hex
  ASSERT (SELECT char_length(public.generate_qr_short_code()) >= 8),
    'Assertion Failed: generate_qr_short_code() returned string shorter than 8 chars';

  RAISE NOTICE 'Migration 198 pre/post-checks passed successfully!';
END;
$$;
