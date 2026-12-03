import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { getPosSettings } from "@/lib/actions/pos-settings";
import { PosSettingsForm } from "@/components/pos/PosSettingsForm";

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

  const settingsResult = await getPosSettings(businessId);
  const initialSettings = settingsResult.success ? settingsResult.data : null;

  return (
    <PosSettingsForm
      businessId={businessId}
      backHref={`/dashboard/businesses/${businessId}/pos`}
      initialSettings={initialSettings}
    />
  );
}
