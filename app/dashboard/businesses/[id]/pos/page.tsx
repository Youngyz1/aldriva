import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { loadPosPickerData } from "@/lib/pos/picker-data";
import { PosRegisterPicker } from "@/components/pos/PosRegisterPicker";

// Business-scoped POS route. Admission matches the Roles page;
// the only view rule is the POS view permission returned by getPosAccess.
export default async function BusinessPosPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const auth = await assertCanAccessBusinessStaffArea(id);
  if (!auth.ok) return notFound();

  const access = await getPosAccess(id);
  if (!access.canView) return notFound();

  const data = await loadPosPickerData(id);

  return (
    <PosRegisterPicker
      businessId={id}
      currency={data.settings?.currency ?? null}
      settingsReady={data.settings !== null}
      registers={data.registers}
      openShifts={data.openShifts}
      busyRegisterIds={data.busyRegisterIds}
      permissions={data.permissions}
      formOptions={data.formOptions}
      loadErrorKey={data.loadErrorKey}
      settingsHref={`/dashboard/businesses/${id}/pos/settings`}
      importHref={`/dashboard/businesses/${id}/pos/import`}
      reportsHref={`/dashboard/businesses/${id}/pos/reports`}
      registerBasePath={`/dashboard/businesses/${id}/pos/register`}
      registerQuery=""
      managerOpenShifts={data.managerOpenShifts}
    />
  );
}
