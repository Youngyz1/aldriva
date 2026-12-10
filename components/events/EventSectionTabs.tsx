"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  IconUsers,
  IconUserCheck,
  IconQrcode,
  IconWorld,
  IconTicket,
} from "@tabler/icons-react";

export type EventSectionTabGroup = "guests" | "design";

export interface EventSectionTabsProps {
  eventId: string;
  group: EventSectionTabGroup;
  isInvitationKind?: boolean;
  canManage?: boolean;
}

export function EventSectionTabs({
  eventId,
  group,
  isInvitationKind = false,
  canManage = true,
}: EventSectionTabsProps) {
  const rawPathname = usePathname();
  const pathname = (rawPathname ?? "").replace(/^\/(?:en|fr)(?=\/|$)/, "");
  const base = `/dashboard/events/${eventId}`;

  const tabs =
    group === "guests"
      ? [
          ...(canManage && isInvitationKind
            ? [
                {
                  id: "guests",
                  label: "Guests & Invites",
                  href: `${base}/guests`,
                  icon: IconUsers,
                },
              ]
            : []),
          ...(canManage
            ? [
                {
                  id: "checkins",
                  label: "Check-ins & Roster",
                  href: `${base}/checkins`,
                  icon: IconUserCheck,
                },
              ]
            : []),
          {
            id: "scan",
            label: "Door Scanner",
            href: `${base}/scan`,
            icon: IconQrcode,
          },
        ]
      : [
          ...(canManage && isInvitationKind
            ? [
                {
                  id: "invitation-page",
                  label: "Invitation Page",
                  href: `${base}/invitation-page`,
                  icon: IconWorld,
                },
              ]
            : []),
          ...(canManage
            ? [
                {
                  id: "ticket-design",
                  label: "Ticket Design",
                  href: `${base}/ticket-design`,
                  icon: IconTicket,
                },
              ]
            : []),
        ];

  if (tabs.length <= 1) return null;

  return (
    <div
      role="navigation"
      aria-label={group === "guests" ? "Guests & check-in views" : "Design views"}
      className="mb-5 inline-flex flex-wrap items-center gap-1.5 rounded-full border border-border bg-card p-1"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = pathname === tab.href || pathname.startsWith(tab.href + "/");
        return (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition sm:text-sm ${
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </div>
  );
}
