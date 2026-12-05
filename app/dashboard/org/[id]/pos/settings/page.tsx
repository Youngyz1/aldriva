import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isOrganizerDashboardBusiness } from "@/lib/organizer-dashboard-classifier";
import { resolveActiveBusiness, getActiveBusinessCookieName } from "@/lib/active-business";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess, getPosPermissions } from "@/lib/staff/pos-access-server";
import { getPosSettings } from "@/lib/actions/pos-settings";
import { PosSettingsForm } from "@/components/pos/PosSettingsForm";
import { EnsureCashierRoleButton } from "@/components/pos/EnsureCashierRoleButton";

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
  const settingsResult = await getPosSettings(activeBusiness.id);
  const initialSettings = settingsResult.success ? settingsResult.data : null;

  return (
    <div className="space-y-8">
      <PosSettingsForm
        businessId={activeBusiness.id}
        backHref={`/dashboard/org/${organizerId}/pos?business=${activeBusiness.id}`}
        initialSettings={initialSettings}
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
