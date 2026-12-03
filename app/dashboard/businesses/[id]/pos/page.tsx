import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { PosPlaceholder } from "@/components/pos/PosPlaceholder";

// Business-scoped POS route (placeholder). Admission matches the Roles page;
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

  return (
    <PosPlaceholder
      settingsHref={`/dashboard/businesses/${id}/pos/settings`}
      importHref={`/dashboard/businesses/${id}/pos/import`}
    />
  );
}
