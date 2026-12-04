-- migration_304_pos_policy_fixes_verification.sql (read-only; every row must show ok = true)
WITH checks AS (
  SELECT 'items_policy_fixed' AS check_name,
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname='public' AND tablename='pos_sale_items'
                   AND policyname='pos_sale_items_select'
                   AND qual LIKE '%s.business_id = pos_sale_items.business_id%') AS ok
  UNION ALL
  SELECT 'payments_policy_fixed',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname='public' AND tablename='pos_sale_payments'
                   AND policyname='pos_sale_payments_select'
                   AND qual LIKE '%s.business_id = pos_sale_payments.business_id%')
  UNION ALL
  SELECT 'no_self_comparison',
         NOT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname='public' AND qual LIKE '%s.business_id = s.business_id%')
  UNION ALL
  SELECT 'sales_auth_uid_wrapped',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname='public' AND tablename='pos_sales'
                   AND policyname='pos_sales_select' AND qual LIKE '%SELECT auth.uid()%')
  UNION ALL
  SELECT 'shifts_auth_uid_wrapped',
         EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname='public' AND tablename='pos_shifts'
                   AND policyname='pos_shifts_select' AND qual LIKE '%SELECT auth.uid()%')
  UNION ALL
  SELECT 'rls_on_all_six',
         (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
           WHERE n.nspname='public' AND c.relrowsecurity
             AND c.relname IN ('pos_registers','pos_shifts','pos_receipt_sequences',
                               'pos_sales','pos_sale_items','pos_sale_payments')) = 6
  UNION ALL
  SELECT 'one_policy_each_except_sequences',
         (SELECT count(*) FROM pg_policies WHERE schemaname='public'
            AND tablename IN ('pos_registers','pos_shifts','pos_sales','pos_sale_items','pos_sale_payments')) = 5
         AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
                           AND tablename='pos_receipt_sequences')
  UNION ALL
  SELECT 'no_client_writes_on_sales',
         NOT has_table_privilege('authenticated','public.pos_sales','INSERT')
         AND NOT has_table_privilege('authenticated','public.pos_sales','UPDATE')
         AND NOT has_table_privilege('authenticated','public.pos_sales','DELETE')
         AND NOT has_table_privilege('anon','public.pos_sales','SELECT')
)
SELECT check_name, ok FROM checks ORDER BY ok, check_name;
