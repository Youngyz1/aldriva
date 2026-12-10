"use client";
/**
 * components/nav/EventBottomBar.tsx
 *
 * Mobile bottom navigation for event dashboard pages.
 * Keeps strict RBAC: ticket_scanner only sees Overview & Door Scanner.
 */
import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  IconLayoutDashboard,
  IconQrcode,
  IconDots,
  IconX,
  IconChevronRight,
  IconActivity,
  IconCamera,
  IconPalette,
  IconArmchair,
  IconUsers,
  IconEdit,
} from "@tabler/icons-react";

export interface EventBottomBarProps {
  eventId: string;
  userRole?: "owner" | "event_manager" | "ticket_scanner" | null;
  isInvitationKind?: boolean;
}

export function EventBottomBar({
  eventId,
  userRole,
  isInvitationKind = false,
}: EventBottomBarProps) {
  const rawPathname = usePathname();
  const pathname = (rawPathname ?? "").replace(/^\/(?:en|fr)(?=\/|$)/, "");
  const [moreOpen, setMoreOpen] = useState(false);
  const base = `/dashboard/events/${eventId}`;
  const canManage = userRole === "owner" || userRole === "event_manager";

  const isOverviewActive =
    pathname === base ||
    pathname === `${base}/overview` ||
    pathname.startsWith(`${base}/overview/`) ||
    pathname.startsWith(`${base}/invitation-home`);
  const isOperationsActive = pathname.startsWith(`${base}/operations`);
  const isGuestsGroupActive =
    pathname.startsWith(`${base}/guests`) ||
    pathname.startsWith(`${base}/checkins`) ||
    pathname.startsWith(`${base}/scan`);
  const isScanActive = pathname.startsWith(`${base}/scan`);

  const moreItems = [
    { label: "Seating", href: `${base}/seating`, icon: IconArmchair, show: canManage },
    {
      label: "Design",
      href: isInvitationKind ? `${base}/invitation-page` : `${base}/ticket-design`,
      icon: IconPalette,
      show: canManage,
    },
    { label: "Memories", href: `${base}/memories`, icon: IconCamera, show: canManage },
    { label: "Team & Staff", href: `${base}/team`, icon: IconUsers, show: canManage },
    { label: "Edit Details", href: `/events/edit/${eventId}`, icon: IconEdit, show: userRole === "owner" },
  ].filter((i) => i.show);

  const tabCls = (active: boolean) =>
    `flex-1 min-h-[48px] h-full flex flex-col items-center justify-center gap-1 transition ${
      active ? "text-primary font-bold" : "text-muted-foreground hover:text-foreground font-medium"
    }`;

  return (
    <>
      <nav
        aria-label="Event navigation"
        className="fixed inset-x-0 bottom-0 z-[var(--z-bottom-bar)] border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <div className="flex h-14 items-center justify-around">
          <Link
            href={`${base}/overview`}
            aria-current={isOverviewActive ? "page" : undefined}
            className={tabCls(isOverviewActive)}
          >
            <IconLayoutDashboard className="h-5 w-5" />
            <span className="text-[11px] leading-none">Overview</span>
          </Link>

          {canManage ? (
            <>
              <Link
                href={`${base}/operations`}
                aria-current={isOperationsActive ? "page" : undefined}
                className={tabCls(isOperationsActive)}
              >
                <IconActivity className="h-5 w-5" />
                <span className="text-[11px] leading-none">Operations</span>
              </Link>

              <Link
                href={isInvitationKind ? `${base}/guests` : `${base}/checkins`}
                aria-current={isGuestsGroupActive ? "page" : undefined}
                className={tabCls(isGuestsGroupActive)}
              >
                <IconUsers className="h-5 w-5" />
                <span className="text-[11px] leading-none">Guests</span>
              </Link>

              {moreItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMoreOpen(true)}
                  aria-expanded={moreOpen}
                  aria-haspopup="dialog"
                  className="flex h-full min-h-[48px] flex-1 flex-col items-center justify-center gap-1 font-medium text-muted-foreground transition hover:text-foreground"
                >
                  <IconDots className="h-5 w-5" />
                  <span className="text-[11px] leading-none">More</span>
                </button>
              )}
            </>
          ) : (
            <Link
              href={`${base}/scan`}
              aria-current={isScanActive ? "page" : undefined}
              className={tabCls(isScanActive)}
            >
              <IconQrcode className="h-5 w-5" />
              <span className="text-[11px] leading-none">Scanner</span>
            </Link>
          )}
        </div>
      </nav>

      {/* More sheet */}
      {moreOpen && moreItems.length > 0 && (
        <div className="fixed inset-0 z-[var(--z-sheet-backdrop)] flex items-end justify-center lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMoreOpen(false)} aria-hidden="true" />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Event navigation"
            className="relative z-[var(--z-sheet)] max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-t-[22px] border-t border-border bg-card p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl animate-in slide-in-from-bottom duration-200"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" />
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Event menu</h2>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <IconX className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-1 divide-y divide-border">
              {moreItems.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    className="group flex min-h-[48px] items-center justify-between rounded-xl px-2 py-3 transition hover:bg-muted/60"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
                          active ? "bg-primary/15 text-primary" : "bg-muted text-foreground"
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <span className={`text-[15px] font-semibold ${active ? "text-primary" : "text-foreground"}`}>
                        {item.label}
                      </span>
                    </div>
                    <IconChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground" />
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
