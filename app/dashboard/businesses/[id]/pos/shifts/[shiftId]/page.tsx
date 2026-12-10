import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { getClosedPosShiftDetail } from "@/lib/actions/pos-shift-reports";
import { PosClosedShiftDetail } from "@/components/pos/PosClosedShiftDetail";

export default async function BusinessPosShiftDetailPage({
  params,
}: {
  params: Promise<{ id: string; shiftId: string }>;
}) {
  const { id, shiftId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const auth = await assertCanAccessBusinessStaffArea(id);
  if (!auth.ok) return notFound();

  const access = await getPosAccess(id);
  if (!access.canView) return notFound();

  const res = await getClosedPosShiftDetail({ businessId: id, shiftId });
  if (!res.success) return notFound();

  return (
    <PosClosedShiftDetail
      businessId={id}
      detail={res.data}
      backHref={`/dashboard/businesses/${id}/pos/shifts`}
      canRefund={res.data.canRefund}
    />
  );
}
