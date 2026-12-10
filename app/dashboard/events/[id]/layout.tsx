import { redirect } from "next/navigation";
import Link from "next/link";
import { IconArrowLeft as ArrowLeft } from "@tabler/icons-react";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { getEventTeamRole, hasEventOrOrganizerAccess } from "@/lib/event-auth";
import { getEventSubNavTabs, type EventUserRole } from "@/lib/event-dashboard-navigation";
import { ManagementShell } from "@/components/management/ManagementShell";
import EventSwitcher from "@/components/events/EventSwitcher.client";
import { EventBottomBar } from "@/components/nav/EventBottomBar";

function iconForTab(id: string): string {
  const map: Record<string, string> = {
    overview: "LayoutDashboard",
    operations: "Activity",
    checkins: "CheckCircle2",
    scan: "QrCode",
    guests: "Users",
    memories: "Camera",
    analytics: "BarChart3",
    design: "Palette",
    "ticket-design": "Palette",
    "invitation-page": "Globe",
    seating: "Armchair",
    team: "Users",
    edit: "Edit3",
  };
  return map[id] ?? "LayoutDashboard";
}

export default async function EventDashboardLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id: eventId } = await params;
  const user = await getCurrentUser();

  if (!user) {
    redirect(`/login?redirect=/dashboard/events/${eventId}/checkins`);
  }

  const admin = createSupabaseAdmin();

  const { data: event } = await admin
    .from("events")
    .select("id, title, slug, user_id, organizer_id, kind")
    .eq("id", eventId)
    .maybeSingle();

  if (!event) {
    redirect("/dashboard/events");
  }

  const hasOrganizerAccess = await hasEventOrOrganizerAccess(user.id, eventId, []);
  const teamRole = hasOrganizerAccess ? null : await getEventTeamRole(user.id, eventId);
  const userRole: EventUserRole = hasOrganizerAccess ? "owner" : teamRole;

  if (!userRole) {
    redirect("/dashboard/events");
  }

  const tabs = getEventSubNavTabs(eventId, userRole, {
    // Round 4 Rule 1: invitation tabs render for invitation-kind events only.
    isInvitationKind: (event as { kind?: string | null } | null)?.kind === "invitation",
  });
  const navGroups = [
    {
      items: tabs.map((tab) => ({
        label: tab.label,
        href: tab.href,
        icon: iconForTab(tab.id),
        matchPrefixes: tab.matchPrefixes,
      })),
    },
  ];

  // Switcher: scoped to same organizer (or personal)
  let switcherItems: { id: string; title: string }[] = [];
  try {
    if (event.organizer_id) {
      const { data } = await admin
        .from("events")
        .select("id, title")
        .eq("organizer_id", event.organizer_id)
        .order("event_date", { ascending: false })
        .limit(50);
      switcherItems = (data ?? []).map((r) => ({ id: String(r.id), title: String(r.title ?? "Untitled") }));
    } else {
      const { data } = await admin.from("events").select("id, title").eq("user_id", user.id).is("organizer_id", null).order("created_at", { ascending: false }).limit(50);
      switcherItems = (data ?? []).map((r) => ({ id: String(r.id), title: String(r.title ?? "Untitled") }));
    }
  } catch {}

  const headerSlot = (
    <div className="px-3 pt-5 space-y-3">
      <Link href="/dashboard" className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-white">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
      </Link>
      <EventSwitcher currentId={eventId} items={switcherItems} variant="light" />
    </div>
  );

  const mobileHeaderSlot = <EventSwitcher currentId={eventId} items={switcherItems} variant="light" />;

  // Map userRole to EventBottomBar's expected type
  const bottomBarRole: "owner" | "event_manager" | "ticket_scanner" | null =
    userRole === "owner" ? "owner"
    : userRole === "event_manager" ? "event_manager"
    : userRole === "ticket_scanner" ? "ticket_scanner"
    : null;

  return (
    <>
      <ManagementShell
        entityLabel="Event"
        entityName={event.title ?? "Event"}
        backHref="/dashboard"
        navGroups={navGroups}
        headerSlot={headerSlot}
        mobileHeaderSlot={mobileHeaderSlot}
        hideHamburger
        bottomBarPadding
      >
        {children}
      </ManagementShell>
      <EventBottomBar
        eventId={eventId}
        userRole={bottomBarRole}
        isInvitationKind={event.kind === "invitation"}
      />
    </>
  );
}
