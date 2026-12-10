import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess, getPosPermissions } from "@/lib/staff/pos-access-server";
import { getPosSettings } from "@/lib/actions/pos-settings";
import { createSupabaseServer } from "@/lib/supabase-server";
import { PosSettingsForm } from "@/components/pos/PosSettingsForm";
import { EnsureCashierRoleButton } from "@/components/pos/EnsureCashierRoleButton";

async function isPosCurrencyLocked(businessId: string): Promise<boolean> {
  try {
    const supabase = await createSupabaseServer();
    const [sales, shifts] = await Promise.all([
      supabase.from("pos_sales").select("id", { count: "exact", head: true }).eq("business_id", businessId).limit(1),
      supabase.from("pos_shifts").select("id", { count: "exact", head: true }).eq("business_id", businessId).limit(1),
    ]);
    if (sales.error || shifts.error) return false;
    return (sales.count ?? 0) > 0 || (shifts.count ?? 0) > 0;
  } catch {
    return false;
  }
}

export default async function BusinessPosSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: businessId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return notFound();

  const access = await getPosAccess(businessId);
  if (!access.canView) return notFound();

  const permissions = await getPosPermissions(businessId);
  // Settings are management-only; hiding the link is not security.
  if (!permissions.canManage) return notFound();

  const [settingsResult, currencyLocked] = await Promise.all([
    getPosSettings(businessId),
    isPosCurrencyLocked(businessId),
  ]);
  const initialSettings = settingsResult.success ? settingsResult.data : null;

  return (
    <div className="space-y-8">
      <PosSettingsForm
        businessId={businessId}
        backHref={`/dashboard/businesses/${businessId}/pos`}
        initialSettings={initialSettings}
        currencyLocked={currencyLocked}
      />
      {permissions.canManage ? (
        <EnsureCashierRoleButton
          businessId={businessId}
          staffHref={`/dashboard/businesses/${businessId}/staff`}
        />
      ) : null}
    </div>
  );
}
