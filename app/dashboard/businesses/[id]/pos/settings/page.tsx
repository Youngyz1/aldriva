import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess, getPosPermissions } from "@/lib/staff/pos-access-server";
import { getPosSettings } from "@/lib/actions/pos-settings";
import { PosSettingsForm } from "@/components/pos/PosSettingsForm";
import { EnsureCashierRoleButton } from "@/components/pos/EnsureCashierRoleButton";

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
  const settingsResult = await getPosSettings(businessId);
  const initialSettings = settingsResult.success ? settingsResult.data : null;

  return (
    <div className="space-y-8">
      <PosSettingsForm
        businessId={businessId}
        backHref={`/dashboard/businesses/${businessId}/pos`}
        initialSettings={initialSettings}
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
