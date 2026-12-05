"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { isUuid } from "@/lib/pos/input";
import { mapEnsureCashierRoleResult } from "@/lib/pos/cashier-role";

export async function ensurePosCashierRole(
  businessId: string,
): Promise<PosActionResult<{ roleId: string; created: boolean; roleActive: boolean; keysAdded: string[]; extraKeys: string[] }>> {
  if (!isUuid(businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_ensure_cashier_role", {
    p_business_id: businessId,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("ensurePosCashierRole", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const mappedResult = mapEnsureCashierRoleResult(data);
  if (!mappedResult) {
    console.error("[ensurePosCashierRole] code=invalid_shape hint=none");
    return posFail("generic_error");
  }

  revalidatePath(`/dashboard/businesses/${businessId}/pos/settings`);
  revalidatePath(`/dashboard/businesses/${businessId}/staff`);
  revalidatePath("/dashboard/org/[id]/pos/settings", "page");
  revalidatePath("/dashboard/org/[id]/staff", "page");

  return posOk(mappedResult);
}
