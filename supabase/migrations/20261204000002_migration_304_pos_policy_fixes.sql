-- migration_304_pos_policy_fixes.sql (applied by hand to staging on 2026-12-04)
-- Fixes: (1) pos_sale_items / pos_sale_payments policies compared s.business_id with itself;
--        (2) bare auth.uid() in pos_sales / pos_shifts policies replaced by (SELECT auth.uid()).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $pre$
DECLARE v_missing text;
BEGIN
  SELECT string_agg(t.p, ', ') INTO v_missing
  FROM (VALUES ('pos_shifts','pos_shifts_select'),
               ('pos_sales','pos_sales_select'),
               ('pos_sale_items','pos_sale_items_select'),
               ('pos_sale_payments','pos_sale_payments_select')) AS t(tbl, p)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_policies x
    WHERE x.schemaname = 'public' AND x.tablename = t.tbl AND x.policyname = t.p);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION_304_PRECONDITION: missing policies: %', v_missing;
  END IF;
END
$pre$;

DROP POLICY pos_shifts_select ON public.pos_shifts;
CREATE POLICY pos_shifts_select ON public.pos_shifts
  FOR SELECT TO authenticated
  USING (
    public.pos_can_manage(business_id, branch_id)
    OR public.staff_has_permission(business_id, 'pos.shift.manage', branch_id)
    OR (cashier_user_id = (SELECT auth.uid()) AND public.pos_can_view(business_id, branch_id))
  );

DROP POLICY pos_sales_select ON public.pos_sales;
CREATE POLICY pos_sales_select ON public.pos_sales
  FOR SELECT TO authenticated
  USING (
    public.pos_can_manage(business_id, branch_id)
    OR public.staff_has_permission(business_id, 'pos.sales.view_all', branch_id)
    OR (cashier_user_id = (SELECT auth.uid())
        AND public.staff_has_permission(business_id, 'pos.sales.view_own', branch_id))
  );

DROP POLICY pos_sale_items_select ON public.pos_sale_items;
CREATE POLICY pos_sale_items_select ON public.pos_sale_items
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pos_sales s
                 WHERE s.id = pos_sale_items.sale_id AND s.business_id = pos_sale_items.business_id));

DROP POLICY pos_sale_payments_select ON public.pos_sale_payments;
CREATE POLICY pos_sale_payments_select ON public.pos_sale_payments
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pos_sales s
                 WHERE s.id = pos_sale_payments.sale_id AND s.business_id = pos_sale_payments.business_id));

DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies
             WHERE schemaname = 'public'
               AND tablename IN ('pos_sale_items','pos_sale_payments')
               AND qual LIKE '%s.business_id = s.business_id%') THEN
    RAISE EXCEPTION 'MIGRATION_304_POSTCONDITION: self-comparison still present';
  END IF;
  IF (SELECT count(*) FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('pos_shifts','pos_sales')
        AND qual LIKE '%SELECT auth.uid()%') <> 2 THEN
    RAISE EXCEPTION 'MIGRATION_304_POSTCONDITION: auth.uid() not wrapped in both policies';
  END IF;
END
$post$;

COMMIT;
NOTIFY pgrst, 'reload schema';
