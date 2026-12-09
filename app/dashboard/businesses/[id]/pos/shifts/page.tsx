import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { listPosRegisters } from "@/lib/actions/pos-registers";
import { listClosedPosShifts } from "@/lib/actions/pos-shift-reports";
import { PosClosedShiftsList } from "@/components/pos/PosClosedShiftsList";

export default async function BusinessPosShiftsPage({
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

  const [registersRes, listRes] = await Promise.all([
    listPosRegisters(id),
    listClosedPosShifts({ businessId: id, limit: 25 }),
  ]);

  const registers = registersRes.success ? registersRes.data : [];
  const initialRows = listRes.success ? listRes.data.rows : [];
  const initialNextCursor = listRes.success ? listRes.data.nextCursor : null;
  const initialErrorKey = listRes.success ? null : listRes.messageKey;

  return (
    <PosClosedShiftsList
      businessId={id}
      registers={registers}
      initialRows={initialRows}
      initialNextCursor={initialNextCursor}
      initialErrorKey={initialErrorKey}
      detailBasePath={`/dashboard/businesses/${id}/pos/shifts`}
      detailQuery=""
    />
  );
}
