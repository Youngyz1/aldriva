import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isOrganizerDashboardBusiness } from "@/lib/organizer-dashboard-classifier";
import { resolveActiveBusiness, getActiveBusinessCookieName } from "@/lib/active-business";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { listPosRegisters } from "@/lib/actions/pos-registers";
import { listClosedPosShifts } from "@/lib/actions/pos-shift-reports";
import { PosClosedShiftsList } from "@/components/pos/PosClosedShiftsList";

export default async function OrgPosShiftsPage({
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

  const [registersRes, listRes] = await Promise.all([
    listPosRegisters(activeBusiness.id),
    listClosedPosShifts({ businessId: activeBusiness.id, limit: 25 }),
  ]);

  const registers = registersRes.success ? registersRes.data : [];
  const initialRows = listRes.success ? listRes.data.rows : [];
  const initialNextCursor = listRes.success ? listRes.data.nextCursor : null;
  const initialErrorKey = listRes.success ? null : listRes.messageKey;

  return (
    <PosClosedShiftsList
      businessId={activeBusiness.id}
      registers={registers}
      initialRows={initialRows}
      initialNextCursor={initialNextCursor}
      initialErrorKey={initialErrorKey}
      detailBasePath={`/dashboard/org/${organizerId}/pos/shifts`}
      detailQuery={`?business=${activeBusiness.id}`}
    />
  );
}
