import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isOrganizerDashboardBusiness } from "@/lib/organizer-dashboard-classifier";
import { resolveActiveBusiness, getActiveBusinessCookieName } from "@/lib/active-business";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { PosRegisterHome } from "@/components/pos/PosRegisterHome";

export default async function OrgPosRegisterPage({
  params,
}: {
  params: Promise<{ id: string; registerId: string }>;
}) {
  const { id: organizerId, registerId } = await params;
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

  return (
    <PosRegisterHome
      businessId={activeBusiness.id}
      registerId={registerId}
      backHref={`/dashboard/org/${organizerId}/pos?business=${activeBusiness.id}`}
    />
  );
}
