import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isOrganizerDashboardBusiness } from "@/lib/organizer-dashboard-classifier";
import { resolveActiveBusiness, getActiveBusinessCookieName } from "@/lib/active-business";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { loadPosPickerData } from "@/lib/pos/picker-data";
import { PosRegisterPicker } from "@/components/pos/PosRegisterPicker";
import { OrgSalesTabs } from "@/components/dashboard/OrgSalesTabs";

export default async function OrgPosPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: organizerId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // Resolve the active business with the same logic the org layout uses, then
  // confirm it belongs to this org before granting access.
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

  const [{ data: org }, data] = await Promise.all([
    admin.from("organizers").select("user_id").eq("id", organizerId).maybeSingle(),
    loadPosPickerData(activeBusiness.id),
  ]);
  const { count: productCount } = org?.user_id
    ? await admin.from("products").select("id", { count: "exact", head: true }).eq("owner_id", org.user_id)
    : { count: 0 };

  return (
    <>
      <OrgSalesTabs
        organizerId={organizerId}
        showShop={(productCount ?? 0) > 0}
        showPos
        showInventory
      />
      <PosRegisterPicker
        businessId={activeBusiness.id}
        currency={data.settings?.currency ?? null}
        settingsReady={data.settings !== null}
        registers={data.registers}
        openShifts={data.openShifts}
        busyRegisterIds={data.busyRegisterIds}
        permissions={data.permissions}
        formOptions={data.formOptions}
        loadErrorKey={data.loadErrorKey}
        settingsHref={`/dashboard/org/${organizerId}/pos/settings?business=${activeBusiness.id}`}
        importHref={`/dashboard/org/${organizerId}/pos/import?business=${activeBusiness.id}`}
        reportsHref={`/dashboard/org/${organizerId}/pos/reports?business=${activeBusiness.id}`}
        registerBasePath={`/dashboard/org/${organizerId}/pos/register`}
        registerQuery={`?business=${activeBusiness.id}`}
      />
    </>

  );
}
