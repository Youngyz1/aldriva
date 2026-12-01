import "server-only";
import { createSupabaseServer } from "@/lib/supabase-server";

type Supabase = Awaited<ReturnType<typeof createSupabaseServer>>;

// Same question the policies ask: business-wide (branch NULL). Errors count as "no".
async function holds(supabase: Supabase, businessId: string, key: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("staff_has_permission", {
    p_business_id: businessId,
    p_permission_key: key,
    p_branch_id: null,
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
