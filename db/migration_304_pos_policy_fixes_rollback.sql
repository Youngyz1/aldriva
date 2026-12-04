-- migration_304_pos_policy_fixes_rollback.sql (prepared, not applied)
-- Restores the policy text exactly as it was after migrations 300 and 301, flaws included.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP POLICY pos_shifts_select ON public.pos_shifts;
CREATE POLICY pos_shifts_select ON public.pos_shifts
  FOR SELECT TO authenticated
  USING (
    public.pos_can_manage(business_id, branch_id)
    OR public.staff_has_permission(business_id, 'pos.shift.manage', branch_id)
    OR (cashier_user_id = auth.uid() AND public.pos_can_view(business_id, branch_id))
  );

DROP POLICY pos_sales_select ON public.pos_sales;
CREATE POLICY pos_sales_select ON public.pos_sales
  FOR SELECT TO authenticated
  USING (
    public.pos_can_manage(business_id, branch_id)
    OR public.staff_has_permission(business_id, 'pos.sales.view_all', branch_id)
    OR (cashier_user_id = auth.uid()
        AND public.staff_has_permission(business_id, 'pos.sales.view_own', branch_id))
  );

DROP POLICY pos_sale_items_select ON public.pos_sale_items;
CREATE POLICY pos_sale_items_select ON public.pos_sale_items
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.id = sale_id AND s.business_id = business_id));

DROP POLICY pos_sale_payments_select ON public.pos_sale_payments;
CREATE POLICY pos_sale_payments_select ON public.pos_sale_payments
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pos_sales s WHERE s.id = sale_id AND s.business_id = business_id));

COMMIT;
NOTIFY pgrst, 'reload schema';
