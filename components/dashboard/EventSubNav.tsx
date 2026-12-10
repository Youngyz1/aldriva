"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconQrcode as QrCode, IconUsers as Users, IconCircleCheck as CheckCircle2, IconEdit as Edit3, IconExternalLink as ExternalLink, IconLayoutDashboard as LayoutDashboard, IconMail as Mail, IconActivity as Activity, IconPalette as Palette, IconChartBar as BarChart3, IconGlobe as Globe, IconCamera as Camera } from "@tabler/icons-react";
import {
  canShowEventPublicPage,
  getEventSubNavTabs,
  type EventSubNavTabId,
  type EventUserRole,
} from "@/lib/event-dashboard-navigation";

export type { EventUserRole };

interface EventSubNavProps {
  eventId: string;
  eventTitle?: string;
  eventSlug?: string | null;
  userRole?: EventUserRole;
}

export default function EventSubNav({
  eventId,
  eventTitle,
  eventSlug,
  userRole = null,
}: EventSubNavProps) {
  const pathname = usePathname();
  const tabs = getEventSubNavTabs(eventId, userRole);

  const tabIcons: Record<EventSubNavTabId, typeof QrCode> = {
    overview: BarChart3,
    operations: Activity,
    checkins: CheckCircle2,
    scan: QrCode,
    guests: Mail,
    design: Palette,
    memories: Camera,
    analytics: BarChart3,
    "ticket-design": Palette,
    "invitation-page": Globe,
    seating: LayoutDashboard,
    team: Users,
    edit: Edit3,
  };

  return (
    // Open tab nav: tabs carry their own active states, no outer card.
    <div className="mb-6 border-b border-zinc-200 pb-3">
      {eventTitle && (
        <div className="mb-2 flex items-center justify-between border-b border-zinc-100 px-3 pb-2.5">
          <h2 className="truncate text-sm font-black text-zinc-900">{eventTitle}</h2>
          {canShowEventPublicPage(userRole, eventSlug) && (
            <Link
              href={`/events/${eventSlug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex shrink-0 items-center gap-1 text-xs font-black text-violet-700 hover:underline"
            >
              Public Page <ExternalLink size={12} />
            </Link>
          )}
        </div>
      )}
      <nav className="flex flex-wrap gap-1.5" aria-label="Event management navigation">
        {tabs.map((tab) => {
          const Icon = tabIcons[tab.id];
          const isActive =
            pathname.startsWith(tab.href) ||
            (tab.matchPrefixes ?? []).some((p) => pathname.startsWith(p));

          return (
            <Link
              key={tab.id}
              href={tab.href}
              className={`flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold transition-all ${
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground"
              }`}
            >
              <Icon size={14} className={isActive ? "text-primary-foreground" : "text-muted-foreground"} />
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
