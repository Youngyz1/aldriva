import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess, getPosPermissions } from "@/lib/staff/pos-access-server";
import { PosImportFlow } from "@/components/pos/PosImportFlow";

export default async function BusinessPosImportPage({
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
  // Import is management-only; hiding the link is not security.
  if (!permissions.canManage) return notFound();

  const admin = createSupabaseAdmin();
  const { data: business } = await admin
    .from("businesses")
    .select("organizer_id")
    .eq("id", businessId)
    .maybeSingle();

  const orgId = String((business as { organizer_id?: string } | null)?.organizer_id ?? "");
  const inventoryHref = orgId
    ? `/dashboard/org/${orgId}/inventory?business=${businessId}`
    : `/dashboard/businesses/${businessId}/pos`;

  return (
    <PosImportFlow
      businessId={businessId}
      settingsHref={`/dashboard/businesses/${businessId}/pos/settings`}
      inventoryHref={inventoryHref}
    />
  );
}
