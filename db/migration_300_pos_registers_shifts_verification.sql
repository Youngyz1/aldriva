-- migration_300_pos_registers_shifts_verification.sql (read-only; every row must show ok = true)
WITH
tables AS (
  SELECT unnest(ARRAY['pos_registers','pos_shifts','pos_receipt_sequences']) AS t
),
expected_constraints AS (
  SELECT * FROM (VALUES
    ('pos_registers','pos_registers_id_business_key'),
    ('pos_registers','pos_registers_code_key'),
    ('pos_registers','pos_registers_code_check'),
    ('pos_registers','pos_registers_name_check'),
    ('pos_registers','pos_registers_status_check'),
    ('pos_registers','pos_registers_branch_fk'),
    ('pos_registers','pos_registers_location_fk'),
    ('pos_shifts','pos_shifts_id_business_key'),
    ('pos_shifts','pos_shifts_status_check'),
    ('pos_shifts','pos_shifts_currency_check'),
    ('pos_shifts','pos_shifts_float_check'),
    ('pos_shifts','pos_shifts_counted_check'),
    ('pos_shifts','pos_shifts_open_key_check'),
    ('pos_shifts','pos_shifts_close_key_check'),
    ('pos_shifts','pos_shifts_state_check'),
    ('pos_shifts','pos_shifts_closed_math_check'),
    ('pos_shifts','pos_shifts_difference_reason_check'),
    ('pos_shifts','pos_shifts_register_fk'),
    ('pos_shifts','pos_shifts_branch_fk'),
    ('pos_shifts','pos_shifts_staff_fk'),
    ('pos_receipt_sequences','pos_receipt_sequences_key'),
    ('pos_receipt_sequences','pos_receipt_sequences_period_check'),
    ('pos_receipt_sequences','pos_receipt_sequences_next_check'),
    ('pos_receipt_sequences','pos_receipt_sequences_register_fk'),
    ('pos_settings','pos_settings_receipt_header_check'),
    ('pos_settings','pos_settings_receipt_footer_check')
  ) AS v(tbl, cname)
),
expected_indexes AS (
  SELECT unnest(ARRAY[
    'pos_registers_business_idx','pos_shifts_open_key_uq','pos_shifts_close_key_uq',
    'pos_shifts_one_open_per_register','pos_shifts_cashier_idx','pos_shifts_register_idx'
  ]) AS iname
),
expected_triggers AS (
  SELECT * FROM (VALUES
    ('pos_registers','trg_pos_registers_guard'),
    ('pos_shifts','trg_pos_shifts_guard'),
    ('pos_registers','trg_pos_registers_touch'),
    ('pos_shifts','trg_pos_shifts_touch'),
    ('pos_receipt_sequences','trg_pos_receipt_sequences_touch')
  ) AS v(tbl, tname)
),
expected_functions AS (
  SELECT unnest(ARRAY['public.pos_register_guard()','public.pos_shift_guard()']) AS sig
),
checks AS (
  SELECT 'tables_exist' AS check_name,
         (SELECT count(*) FROM tables WHERE to_regclass('public.' || t) IS NOT NULL) = 3 AS ok
  UNION ALL
  SELECT 'rls_enabled_on_all_three',
         (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relrowsecurity
             AND c.relname IN (SELECT t FROM tables)) = 3
  UNION ALL
  SELECT 'all_constraints_present',
         NOT EXISTS (
           SELECT 1 FROM expected_constraints e
            WHERE NOT EXISTS (
              SELECT 1 FROM pg_constraint k
               WHERE k.conname = e.cname
                 AND k.conrelid = to_regclass('public.' || e.tbl)))
  UNION ALL
  SELECT 'staff_fk_set_null_column_list',
         EXISTS (SELECT 1 FROM pg_constraint k
                  WHERE k.conname = 'pos_shifts_staff_fk'
                    AND k.conrelid = to_regclass('public.pos_shifts')
                    AND k.confdeltype = 'n')
  UNION ALL
  SELECT 'all_indexes_present',
         NOT EXISTS (
           SELECT 1 FROM expected_indexes e
            WHERE NOT EXISTS (SELECT 1 FROM pg_indexes i
                               WHERE i.schemaname = 'public' AND i.indexname = e.iname))
  UNION ALL
  SELECT 'one_open_shift_index_is_partial_unique',
         EXISTS (SELECT 1 FROM pg_indexes i
                  WHERE i.schemaname = 'public' AND i.indexname = 'pos_shifts_one_open_per_register'
                    AND i.indexdef ILIKE 'CREATE UNIQUE INDEX%'
                    AND i.indexdef ILIKE '%WHERE%open%')
  UNION ALL
  SELECT 'all_triggers_present',
         NOT EXISTS (
           SELECT 1 FROM expected_triggers e
            WHERE NOT EXISTS (
              SELECT 1 FROM pg_trigger g
               WHERE g.tgname = e.tname AND NOT g.tgisinternal
                 AND g.tgrelid = to_regclass('public.' || e.tbl)))
  UNION ALL
  SELECT 'functions_exist',
         NOT EXISTS (SELECT 1 FROM expected_functions e WHERE to_regprocedure(e.sig) IS NULL)
  UNION ALL
  SELECT 'functions_owned_by_postgres',
         NOT EXISTS (
           SELECT 1 FROM expected_functions e
             JOIN pg_proc p ON p.oid = to_regprocedure(e.sig)
            WHERE pg_get_userbyid(p.proowner) <> 'postgres')
  UNION ALL
  SELECT 'functions_not_executable_by_clients',
         NOT EXISTS (
           SELECT 1 FROM expected_functions e
            WHERE to_regprocedure(e.sig) IS NOT NULL
              AND (has_function_privilege('anon', to_regprocedure(e.sig), 'EXECUTE')
                OR has_function_privilege('authenticated', to_regprocedure(e.sig), 'EXECUTE')
                OR has_function_privilege('service_role', to_regprocedure(e.sig), 'EXECUTE')))
  UNION ALL
  SELECT 'functions_pin_search_path',
         NOT EXISTS (
           SELECT 1 FROM expected_functions e
             JOIN pg_proc p ON p.oid = to_regprocedure(e.sig)
            WHERE p.proconfig IS NULL
               OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%'))
  UNION ALL
  SELECT 'receipt_columns_on_settings',
         (SELECT count(*) FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'pos_settings'
             AND column_name IN ('receipt_header','receipt_footer')) = 2
  UNION ALL
  SELECT 'registers_shifts_select_only_for_authenticated',
         has_table_privilege('authenticated', 'public.pos_registers', 'SELECT')
         AND has_table_privilege('authenticated', 'public.pos_shifts', 'SELECT')
         AND NOT has_table_privilege('authenticated', 'public.pos_registers', 'INSERT')
         AND NOT has_table_privilege('authenticated', 'public.pos_registers', 'UPDATE')
         AND NOT has_table_privilege('authenticated', 'public.pos_registers', 'DELETE')
         AND NOT has_table_privilege('authenticated', 'public.pos_shifts', 'INSERT')
         AND NOT has_table_privilege('authenticated', 'public.pos_shifts', 'UPDATE')
         AND NOT has_table_privilege('authenticated', 'public.pos_shifts', 'DELETE')
  UNION ALL
  SELECT 'service_role_select_only',
         has_table_privilege('service_role', 'public.pos_registers', 'SELECT')
         AND has_table_privilege('service_role', 'public.pos_shifts', 'SELECT')
         AND NOT has_table_privilege('service_role', 'public.pos_registers', 'INSERT')
         AND NOT has_table_privilege('service_role', 'public.pos_shifts', 'INSERT')
  UNION ALL
  SELECT 'anon_has_no_access',
         NOT has_table_privilege('anon', 'public.pos_registers', 'SELECT')
         AND NOT has_table_privilege('anon', 'public.pos_shifts', 'SELECT')
         AND NOT has_table_privilege('anon', 'public.pos_receipt_sequences', 'SELECT')
  UNION ALL
  SELECT 'receipt_sequences_closed_to_clients',
         NOT has_table_privilege('authenticated', 'public.pos_receipt_sequences', 'SELECT')
         AND NOT has_table_privilege('authenticated', 'public.pos_receipt_sequences', 'INSERT')
         AND NOT has_table_privilege('authenticated', 'public.pos_receipt_sequences', 'UPDATE')
         AND NOT has_table_privilege('service_role', 'public.pos_receipt_sequences', 'SELECT')
         AND NOT has_table_privilege('service_role', 'public.pos_receipt_sequences', 'INSERT')
         AND NOT EXISTS (SELECT 1 FROM pg_policies
                          WHERE schemaname = 'public' AND tablename = 'pos_receipt_sequences')
  UNION ALL
  SELECT 'select_policies_present',
         (SELECT count(*) FROM pg_policies
           WHERE schemaname = 'public' AND cmd = 'SELECT' AND roles = '{authenticated}'
             AND policyname IN ('pos_registers_select','pos_shifts_select')) = 2
)
SELECT check_name, ok FROM checks ORDER BY ok, check_name;
