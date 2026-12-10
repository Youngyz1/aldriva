export type EventUserRole = "owner" | "event_manager" | "ticket_scanner" | null;

export type EventSubNavTabId =
  | "overview"
  | "operations"
  | "guests"
  | "checkins"
  | "scan"
  | "seating"
  | "design"
  | "memories"
  | "analytics"
  | "team"
  | "edit"
  | "ticket-design"
  | "invitation-page";

export type EventSubNavTab = {
  id: EventSubNavTabId;
  label: string;
  href: string;
  matchPrefixes?: string[];
};

export function getEventSubNavTabs(
  eventId: string,
  userRole: EventUserRole,
  opts?: { isInvitationKind?: boolean }
): EventSubNavTab[] {
  const isOrganizer = userRole === "owner";
  const isEventManager = userRole === "event_manager";
  const canManageEvent = isOrganizer || isEventManager;
  const isInvitationKind = opts?.isInvitationKind !== false;
  const base = `/dashboard/events/${eventId}`;

  const tabs: EventSubNavTab[] = [];

  if (canManageEvent) {
    tabs.push({
      id: "overview",
      label: "Overview",
      href: `${base}/overview`,
      matchPrefixes: [`${base}/invitation-home`],
    });
  } else if (userRole === "ticket_scanner") {
    tabs.push({
      id: "overview",
      label: "Overview",
      href: `${base}/overview`,
    });
  }

  if (canManageEvent) {
    tabs.push({
      id: "operations",
      label: "Operations",
      href: `${base}/operations`,
    });
  }

  if (canManageEvent) {
    tabs.push({
      id: "guests",
      label: "Guests",
      href: isInvitationKind ? `${base}/guests` : `${base}/checkins`,
      matchPrefixes: [`${base}/guests`, `${base}/checkins`, `${base}/scan`],
    });
  } else if (userRole === "ticket_scanner") {
    // Scanner staff never see Guests & Invites or Check-ins & Roster.
    tabs.push({
      id: "scan",
      label: "Door Scanner",
      href: `${base}/scan`,
    });
  }

  if (canManageEvent) {
    tabs.push({
      id: "seating",
      label: "Seating",
      href: `${base}/seating`,
    });
  }

  if (canManageEvent) {
    tabs.push({
      id: "design",
      label: "Design",
      href: isInvitationKind ? `${base}/invitation-page` : `${base}/ticket-design`,
      matchPrefixes: [
        `${base}/invitation-page`,
        `${base}/ticket-design`,
        `${base}/invitation-design`,
      ],
    });
  }

  if (canManageEvent) {
    tabs.push({
      id: "memories",
      label: "Memories",
      href: `${base}/memories`,
    });
    tabs.push({
      id: "analytics",
      label: "Analytics",
      href: `${base}/analytics`,
    });
  }

  if (canManageEvent) {
    tabs.push({
      id: "team",
      label: "Team & Staff",
      href: `${base}/team`,
    });
  }

  if (isOrganizer) {
    tabs.push({
      id: "edit",
      label: "Edit Details",
      href: `/events/edit/${eventId}`,
    });
  }

  return tabs;
}

export function canShowEventPublicPage(userRole: EventUserRole, eventSlug?: string | null) {
  return userRole === "owner" && Boolean(eventSlug);
}
