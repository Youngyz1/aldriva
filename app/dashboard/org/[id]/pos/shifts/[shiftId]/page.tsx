import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isOrganizerDashboardBusiness } from "@/lib/organizer-dashboard-classifier";
import { resolveActiveBusiness, getActiveBusinessCookieName } from "@/lib/active-business";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { getClosedPosShiftDetail } from "@/lib/actions/pos-shift-reports";
import { PosClosedShiftDetail } from "@/components/pos/PosClosedShiftDetail";

export default async function OrgPosShiftDetailPage({
  params,
}: {
  params: Promise<{ id: string; shiftId: string }>;
}) {
  const { id: organizerId, shiftId } = await params;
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

  const res = await getClosedPosShiftDetail({ businessId: activeBusiness.id, shiftId });
  if (!res.success) return notFound();

  return (
    <PosClosedShiftDetail
      businessId={activeBusiness.id}
      detail={res.data}
      backHref={`/dashboard/org/${organizerId}/pos/shifts?business=${activeBusiness.id}`}
      canRefund={res.data.canRefund}
    />
  );
}
