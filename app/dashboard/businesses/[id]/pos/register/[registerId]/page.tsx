import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { PosRegisterHome } from "@/components/pos/PosRegisterHome";

export default async function BusinessPosRegisterPage({
  params,
}: {
  params: Promise<{ id: string; registerId: string }>;
}) {
  const { id, registerId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const auth = await assertCanAccessBusinessStaffArea(id);
  if (!auth.ok) return notFound();

  const access = await getPosAccess(id);
  if (!access.canView) return notFound();

  return (
    <PosRegisterHome
      businessId={id}
      registerId={registerId}
      backHref={`/dashboard/businesses/${id}/pos`}
    />
  );
}
