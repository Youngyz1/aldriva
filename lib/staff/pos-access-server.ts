import "server-only";
import { createSupabaseServer } from "@/lib/supabase-server";
import type { PosPermissions } from "@/lib/pos/types";

type Supabase = Awaited<ReturnType<typeof createSupabaseServer>>;

// Same question the policies ask: business-wide (branch NULL) by default. Errors count as "no".
async function holds(supabase: Supabase, businessId: string, key: string, branchId: string | null = null): Promise<boolean> {
  const { data, error } = await supabase.rpc("staff_has_permission", {
    p_business_id: businessId,
    p_permission_key: key,
    p_branch_id: branchId,
  });
  return !error && data === true;
}

// POS is permission-only: the answer is pos.view with a NULL branch, the same
// row the database policies read. Business type, capabilities, and registries
// do not gate POS. A future per-business "POS enabled" toggle will be added
// inside this function only; callers must not duplicate that rule.
export async function getPosAccess(
  businessId: string,
): Promise<{ canView: boolean }> {
  const supabase = await createSupabaseServer();
  const canView = await holds(supabase, businessId, "pos.view");
  return { canView };
}

// UI hints only; database functions/RPCs enforce the real gates.
export async function getPosPermissions(
  businessId: string,
  branchId: string | null = null,
): Promise<PosPermissions> {
  const supabase = await createSupabaseServer();
  const [canView, canSell, canShiftOpen, canShiftClose, canShiftManage, canSalesViewOwn, canSalesViewAll, canDiscountOverride, canPriceOverride, canCustomItem, canCashMovement, canReports, canManageRes] =
    await Promise.all([
      holds(supabase, businessId, "pos.view", branchId),
      holds(supabase, businessId, "pos.sell", branchId),
      holds(supabase, businessId, "pos.shift.open", branchId),
      holds(supabase, businessId, "pos.shift.close", branchId),
      holds(supabase, businessId, "pos.shift.manage", branchId),
      holds(supabase, businessId, "pos.sales.view_own", branchId),
      holds(supabase, businessId, "pos.sales.view_all", branchId),
      holds(supabase, businessId, "pos.discount.override", branchId),
      holds(supabase, businessId, "pos.price.override", branchId),
      holds(supabase, businessId, "pos.custom_item", branchId),
      holds(supabase, businessId, "pos.cash.movement", branchId),
      holds(supabase, businessId, "pos.reports.view", branchId),
      supabase.rpc("pos_can_manage", { p_business_id: businessId, p_branch_id: branchId }),
    ]);
  const canManage = !canManageRes.error && canManageRes.data === true;
  return {
    canView,
    canSell,
    canShiftOpen,
    canShiftClose,
    canShiftManage,
    canSalesViewOwn,
    canSalesViewAll,
    canDiscountOverride,
    canPriceOverride,
    canCustomItem,
    canCashMovement,
    canReports: canReports || canManage,
    canManage,
  };
}
