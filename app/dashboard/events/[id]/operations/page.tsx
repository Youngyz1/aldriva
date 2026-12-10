import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasEventOrOrganizerAccess } from "@/lib/event-auth";
import { calculateEventOperationalMetrics } from "@/lib/event-metrics";
import { getEventAuditHistory } from "@/lib/event-audit";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import OperationsDashboardClient, { type StaffOnDutyMember } from "./OperationsDashboardClient";

export default async function EventOperationsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: eventId } = await params;
  const user = await getCurrentUser();

  if (!user) {
    redirect(`/login?redirect=/dashboard/events/${eventId}/operations`);
  }

  const canManage = await hasEventOrOrganizerAccess(user.id, eventId, ["event_manager"]);
  if (!canManage) {
    redirect(`/dashboard/events/${eventId}/scan`);
  }

  const admin = createSupabaseAdmin();

  const [metrics, auditHistory, { data: rawTeam }] = await Promise.all([
    calculateEventOperationalMetrics(eventId),
    getEventAuditHistory(eventId, { limit: 20 }),
    admin
      .from("event_team_members")
      .select("id, user_id, role, role_label, position_label, staff_name, status")
      .eq("event_id", eventId)
      .eq("status", "active")
      .order("created_at", { ascending: false }),
  ]);

  const userIds = (rawTeam ?? []).map((m) => m.user_id).filter(Boolean) as string[];
  const profileNames: Record<string, string> = {};
  if (userIds.length > 0) {
    const { data: profiles } = await admin
      .from("profiles")
      .select("id, full_name")
      .in("id", userIds);
    for (const p of profiles ?? []) {
      if (p.full_name) profileNames[p.id] = p.full_name;
    }
  }

  const staffOnDuty: StaffOnDutyMember[] = (rawTeam ?? []).map((m) => ({
    id: m.id,
    name: m.staff_name || (m.user_id ? profileNames[m.user_id] : null) || m.role_label || "Staff member",
    role: m.role,
    roleLabel: m.role_label ?? null,
    positionLabel: m.position_label ?? null,
  }));

  return (
    <OperationsDashboardClient
      eventId={eventId}
      initialMetrics={metrics}
      initialAudit={auditHistory.items}
      staffOnDuty={staffOnDuty}
    />
  );
}
