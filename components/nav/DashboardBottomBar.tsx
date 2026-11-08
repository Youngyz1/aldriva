"use client";

/**
 * components/nav/DashboardBottomBar.tsx
 *
 * Single 4-tab bottom navigation bar for mobile dashboard layouts.
 * docs/design/dashboard-overview/06-mobile-navigation-spec.md §1.
 */

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  IconLayoutDashboard as LayoutDashboard,
  IconActivity as Activity,
  IconWorld as World,
  IconBriefcase as Briefcase,
  IconDots as Dots,
} from "@tabler/icons-react";
import { DashboardMoreSheet } from "./DashboardMoreSheet";

export interface DashboardBottomBarProps {
  orgId: string;
  hasLiveDomain?: boolean;
  capabilities?: readonly string[];
  attentionCount?: number;
}

export function DashboardBottomBar({
  orgId,
  hasLiveDomain = true,
  capabilities = [],
  attentionCount = 0,
}: DashboardBottomBarProps) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);

  const caps = new Set(capabilities);
  const hasOrders = caps.has("ORDERS") || caps.has("ONLINE_ORDERING");
  const hasBookings = caps.has("BOOKINGS") || caps.has("APPOINTMENTS") || caps.has("TABLES") || caps.has("RESERVATIONS");
  const hasServices = caps.has("SERVICES");
  const hasMenu = caps.has("MENU");
  const hasProducts = caps.has("PRODUCTS");

  // Determine Tab 2 (Live ops vs Website)
  const isLiveOps = hasLiveDomain && (hasOrders || hasBookings || caps.has("EVENTS") || caps.has("FUNDRAISING"));
  let tab2Href = `/dashboard/org/${orgId}/website`;
  let tab2Label = "Website";
  let Tab2Icon = World;

  if (isLiveOps) {
    tab2Label = "Live ops";
    Tab2Icon = Activity;
    if (hasOrders) {
      tab2Href = `/dashboard/org/${orgId}/orders`;
    } else if (hasBookings) {
      tab2Href = `/dashboard/org/${orgId}/reservations`;
    } else if (caps.has("EVENTS")) {
      tab2Href = `/dashboard/org/${orgId}/events`;
    } else if (caps.has("FUNDRAISING")) {
      tab2Href = `/dashboard/org/${orgId}/fundraisers`;
    } else {
      tab2Href = `/dashboard/org/${orgId}/orders`;
    }
  }

  // Determine Tab 3 (Manage)
  let tab3Href = `/dashboard/org/${orgId}/services`;
  if (hasServices) {
    tab3Href = `/dashboard/org/${orgId}/services`;
  } else if (hasMenu) {
    tab3Href = `/dashboard/org/${orgId}/menu`;
  } else if (hasProducts) {
    tab3Href = `/dashboard/org/${orgId}/products`;
  } else if (caps.has("EVENTS")) {
    tab3Href = `/dashboard/org/${orgId}/events`;
  } else {
    tab3Href = `/dashboard/org/${orgId}/website`;
  }

  // Active state matchers
  const isOverviewActive =
    pathname === `/dashboard/org/${orgId}` ||
    pathname === `/dashboard/org/${orgId}/overview` ||
    pathname.startsWith(`/dashboard/org/${orgId}/overview/`);

  const isTab2Active = isLiveOps
    ? pathname.includes("/orders") ||
      pathname.includes("/reservations") ||
      pathname.includes("/live")
    : pathname.includes("/website");

  const isTab3Active =
    !isTab2Active &&
    (pathname.includes("/services") ||
      pathname.includes("/menu") ||
      pathname.includes("/products") ||
      pathname.includes("/manage") ||
      (pathname.includes("/website") && !isLiveOps));

  return (
    <>
      <nav
        aria-label="Mobile workspace navigation"
        className="fixed inset-x-0 bottom-0 z-[var(--z-bottom-bar)] bg-white border-t border-zinc-200 pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <div className="flex items-center justify-around h-14">
          {/* Tab 1: Overview */}
          <Link
            href={`/dashboard/org/${orgId}/overview`}
            aria-current={isOverviewActive ? "page" : undefined}
            className={`flex-1 min-h-[48px] h-full flex flex-col items-center justify-center gap-1 transition ${
              isOverviewActive
                ? "text-[var(--primary)] font-bold"
                : "text-zinc-500 hover:text-zinc-900 font-medium"
            }`}
          >
            <div className="relative">
              <LayoutDashboard className="h-5 w-5" />
              {attentionCount > 0 && (
                <span
                  className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-brand-700"
                  aria-hidden="true"
                />
              )}
            </div>
            <span className="text-[11px] leading-none">Overview</span>
          </Link>

          {/* Tab 2: Live ops or Website */}
          <Link
            href={tab2Href}
            aria-current={isTab2Active ? "page" : undefined}
            className={`flex-1 min-h-[48px] h-full flex flex-col items-center justify-center gap-1 transition ${
              isTab2Active
                ? "text-[var(--primary)] font-bold"
                : "text-zinc-500 hover:text-zinc-900 font-medium"
            }`}
          >
            <Tab2Icon className="h-5 w-5" />
            <span className="text-[11px] leading-none">{tab2Label}</span>
          </Link>

          {/* Tab 3: Manage */}
          <Link
            href={tab3Href}
            aria-current={isTab3Active ? "page" : undefined}
            className={`flex-1 min-h-[48px] h-full flex flex-col items-center justify-center gap-1 transition ${
              isTab3Active
                ? "text-[var(--primary)] font-bold"
                : "text-zinc-500 hover:text-zinc-900 font-medium"
            }`}
          >
            <Briefcase className="h-5 w-5" />
            <span className="text-[11px] leading-none">Manage</span>
          </Link>

          {/* Tab 4: More */}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            className="flex-1 min-h-[48px] h-full flex flex-col items-center justify-center gap-1 text-zinc-500 hover:text-zinc-900 font-medium transition"
          >
            <Dots className="h-5 w-5" />
            <span className="text-[11px] leading-none">More</span>
          </button>
        </div>
      </nav>

      <DashboardMoreSheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        orgId={orgId}
        capabilities={capabilities}
      />
    </>
  );
}
