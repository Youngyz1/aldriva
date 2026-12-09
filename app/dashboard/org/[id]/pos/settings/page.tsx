import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isOrganizerDashboardBusiness } from "@/lib/organizer-dashboard-classifier";
import { resolveActiveBusiness, getActiveBusinessCookieName } from "@/lib/active-business";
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

export default async function OrgPosSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: organizerId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const admin = createSupabaseAdmin();
  const { data: businesses } = await admin
    .from("businesses")
    .select("id, name, slug, status, industry, category, business_type, offerings, logo, country, created_at")
    .eq("organizer_id", organizerId);

  const eligibleBusinesses = (businesses ?? []).filter(isOrganizerDashboardBusiness);
  const cookieStore = await cookies();
  const cookieBusinessId = cookieStore.get(getActiveBusinessCookieName(organizerId))?.value ?? null;
  const activeBusiness = resolveActiveBusiness(eligibleBusinesses, { cookieBusinessId });
  if (!activeBusiness) return notFound();

  const auth = await assertCanAccessBusinessStaffArea(activeBusiness.id);
  if (!auth.ok) return notFound();

  const access = await getPosAccess(activeBusiness.id);
  if (!access.canView) return notFound();

  const permissions = await getPosPermissions(activeBusiness.id);
  const [settingsResult, currencyLocked] = await Promise.all([
    getPosSettings(activeBusiness.id),
    isPosCurrencyLocked(activeBusiness.id),
  ]);
  const initialSettings = settingsResult.success ? settingsResult.data : null;

  return (
    <div className="space-y-8">
      <PosSettingsForm
        businessId={activeBusiness.id}
        backHref={`/dashboard/org/${organizerId}/pos?business=${activeBusiness.id}`}
        initialSettings={initialSettings}
        currencyLocked={currencyLocked}
      />
      {permissions.canManage ? (
        <EnsureCashierRoleButton
          businessId={activeBusiness.id}
          staffHref={`/dashboard/org/${organizerId}/staff`}
        />
      ) : null}
    </div>
  );
}
