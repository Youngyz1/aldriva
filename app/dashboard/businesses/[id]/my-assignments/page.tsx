import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import MyAssignmentsList from "@/components/staff/MyAssignmentsList";

export default async function MyAssignmentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Server guard: must be an active staff member / organizer for this business.
  const auth = await assertCanAccessBusinessStaffArea(id);
  if (!auth.ok) return notFound();

  const locale = await getLocale();
  const fr = locale === "fr";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-zinc-900">{fr ? "Mes affectations" : "My assignments"}</h1>
        <p className="mt-1 text-sm text-zinc-500">{fr ? "Vos affectations (lecture seule)." : "Your own assignments (read-only)."}</p>
      </div>
      <MyAssignmentsList businessId={id} />
    </div>
  );
}
