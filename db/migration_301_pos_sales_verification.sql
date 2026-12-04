-- migration_301_pos_sales_verification.sql (read-only; every row must show ok = true)
-- Policies are checked for existence only. Their text is verified by migration_304_pos_policy_fixes_verification.sql.
WITH
tables AS (
  SELECT unnest(ARRAY['pos_sales','pos_sale_items','pos_sale_payments']) AS t
),
expected_constraints AS (
  SELECT * FROM (VALUES
    ('pos_sales','pos_sales_id_business_key'),
    ('pos_sales','pos_sales_receipt_key'),
    ('pos_sales','pos_sales_idempotency_key'),
    ('pos_sales','pos_sales_source_check'),
    ('pos_sales','pos_sales_status_check'),
    ('pos_sales','pos_sales_currency_check'),
    ('pos_sales','pos_sales_offline_origin_check'),
    ('pos_sales','pos_sales_money_check'),
    ('pos_sales','pos_sales_paid_check'),
    ('pos_sales','pos_sales_receipt_check'),
    ('pos_sales','pos_sales_key_check'),
    ('pos_sales','pos_sales_register_fk'),
    ('pos_sales','pos_sales_shift_fk'),
    ('pos_sales','pos_sales_branch_fk'),
    ('pos_sale_items','pos_sale_items_id_business_key'),
    ('pos_sale_items','pos_sale_items_line_key'),
    ('pos_sale_items','pos_sale_items_kind_check'),
    ('pos_sale_items','pos_sale_items_source_check'),
    ('pos_sale_items','pos_sale_items_name_check'),
    ('pos_sale_items','pos_sale_items_qty_check'),
    ('pos_sale_items','pos_sale_items_rate_check'),
    ('pos_sale_items','pos_sale_items_money_check'),
    ('pos_sale_items','pos_sale_items_tracked_check'),
    ('pos_sale_items','pos_sale_items_anomaly_check'),
    ('pos_sale_items','pos_sale_items_sale_fk'),
    ('pos_sale_items','pos_sale_items_item_fk'),
    ('pos_sale_items','pos_sale_items_location_fk'),
    ('pos_sale_payments','pos_sale_payments_id_business_key'),
    ('pos_sale_payments','pos_sale_payments_method_check'),
    ('pos_sale_payments','pos_sale_payments_status_check'),
    ('pos_sale_payments','pos_sale_payments_amount_check'),
    ('pos_sale_payments','pos_sale_payments_cash_check'),
    ('pos_sale_payments','pos_sale_payments_ref_check'),
    ('pos_sale_payments','pos_sale_payments_ref_required_check'),
    ('pos_sale_payments','pos_sale_payments_sale_fk')
  ) AS v(tbl, cname)
),
expected_indexes AS (
  SELECT unnest(ARRAY[
    'pos_sales_provisional_uq','pos_sales_business_time_idx','pos_sales_shift_idx','pos_sales_cashier_idx',
    'pos_sale_items_sale_idx','pos_sale_items_item_idx','pos_sale_items_anomaly_idx',
    'pos_sale_payments_sale_idx'
  ]) AS iname
),
expected_triggers AS (
  SELECT * FROM (VALUES
    ('pos_sales','trg_pos_sales_guard'),
    ('pos_sale_items','trg_pos_sale_items_guard'),
    ('pos_sale_payments','trg_pos_sale_payments_guard'),
    ('pos_sales','trg_pos_sales_touch'),
    ('pos_settings','trg_pos_settings_currency_lock')
  ) AS v(tbl, tname)
),
expected_functions AS (
  SELECT unnest(ARRAY[
    'public.pos_sales_guard()','public.pos_sale_items_guard()',
    'public.pos_sale_payments_guard()','public.pos_settings_currency_lock()'
  ]) AS sig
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
  SELECT 'all_indexes_present',
         NOT EXISTS (
           SELECT 1 FROM expected_indexes e
            WHERE NOT EXISTS (SELECT 1 FROM pg_indexes i
                               WHERE i.schemaname = 'public' AND i.indexname = e.iname))
  UNION ALL
  SELECT 'provisional_receipt_index_is_partial_unique',
         EXISTS (SELECT 1 FROM pg_indexes i
                  WHERE i.schemaname = 'public' AND i.indexname = 'pos_sales_provisional_uq'
                    AND i.indexdef ILIKE 'CREATE UNIQUE INDEX%'
                    AND i.indexdef ILIKE '%WHERE%provisional_receipt_number IS NOT NULL%')
  UNION ALL
  SELECT 'all_triggers_present',
         NOT EXISTS (
           SELECT 1 FROM expected_triggers e
            WHERE NOT EXISTS (
              SELECT 1 FROM pg_trigger g
               WHERE g.tgname = e.tname AND NOT g.tgisinternal
                 AND g.tgrelid = to_regclass('public.' || e.tbl)))
  UNION ALL
  SELECT 'delete_guard_triggers_cover_update_and_delete',
         (SELECT count(*) FROM pg_trigger g
           WHERE NOT g.tgisinternal
             AND g.tgname IN ('trg_pos_sales_guard','trg_pos_sale_items_guard','trg_pos_sale_payments_guard')
             AND (g.tgtype & 16) <> 0   -- UPDATE
             AND (g.tgtype & 8) <> 0    -- DELETE
             AND (g.tgtype & 2) <> 0    -- BEFORE
             AND (g.tgtype & 1) <> 0) = 3  -- ROW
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
  SELECT 'select_only_for_authenticated_and_service_role',
         has_table_privilege('authenticated', 'public.pos_sales', 'SELECT')
         AND has_table_privilege('authenticated', 'public.pos_sale_items', 'SELECT')
         AND has_table_privilege('authenticated', 'public.pos_sale_payments', 'SELECT')
         AND has_table_privilege('service_role', 'public.pos_sales', 'SELECT')
         AND has_table_privilege('service_role', 'public.pos_sale_items', 'SELECT')
         AND has_table_privilege('service_role', 'public.pos_sale_payments', 'SELECT')
  UNION ALL
  SELECT 'no_client_or_service_writes',
         NOT EXISTS (
           SELECT 1 FROM tables t
             CROSS JOIN (VALUES ('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE')) AS p(priv)
             CROSS JOIN (VALUES ('authenticated'),('service_role'),('anon')) AS r(rolname)
            WHERE has_table_privilege(r.rolname, 'public.' || t.t, p.priv))
  UNION ALL
  SELECT 'anon_has_no_select',
         NOT EXISTS (SELECT 1 FROM tables t WHERE has_table_privilege('anon', 'public.' || t.t, 'SELECT'))
  UNION ALL
  SELECT 'select_policies_present',
         (SELECT count(*) FROM pg_policies
           WHERE schemaname = 'public' AND cmd = 'SELECT' AND roles = '{authenticated}'
             AND policyname IN ('pos_sales_select','pos_sale_items_select','pos_sale_payments_select')) = 3
  UNION ALL
  SELECT 'payment_methods_allow_list',
         EXISTS (SELECT 1 FROM pg_constraint k
                  WHERE k.conname = 'pos_sale_payments_method_check'
                    AND k.conrelid = to_regclass('public.pos_sale_payments')
                    AND pg_get_constraintdef(k.oid) LIKE '%card_external%'
                    AND pg_get_constraintdef(k.oid) LIKE '%card_stripe%'
                    AND pg_get_constraintdef(k.oid) LIKE '%bank_transfer%'
                    AND pg_get_constraintdef(k.oid) LIKE '%mobile_money%')
  UNION ALL
  SELECT 'transfer_and_mobile_money_need_reference',
         EXISTS (SELECT 1 FROM pg_constraint k
                  WHERE k.conname = 'pos_sale_payments_ref_required_check'
                    AND k.conrelid = to_regclass('public.pos_sale_payments')
                    AND pg_get_constraintdef(k.oid) LIKE '%provider_ref IS NOT NULL%')
)
SELECT check_name, ok FROM checks ORDER BY ok, check_name;
