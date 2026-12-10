"use client";
import Link from "next/link";
import { ReactNode, useState } from "react";
import { usePathname } from "next/navigation";
import { IconArrowLeft as ArrowLeft } from "@tabler/icons-react";
import AppSidebar from "@/components/nav/AppSidebar";
import SidebarNavList from "@/components/nav/SidebarNavList";
import { MobileHamburgerButton, MobileDrawer } from "@/components/nav/MobileDrawer";
import type { NavGroup } from "@/components/nav/nav-active";

export function ManagementShell({
  entityLabel,
  entityName,
  backHref,
  navGroups,
  children,
  headerSlot,
  mobileHeaderSlot,
  hideHamburger,
  bottomBarPadding,
  hideBackLink,
}: {
  entityLabel: string;
  entityName: string;
  backHref: string;
  navGroups: NavGroup[];
  children: ReactNode;
  headerSlot?: ReactNode;
  mobileHeaderSlot?: ReactNode;
  /** When true, hides the mobile hamburger button and drawer (bottom bar handles nav). */
  hideHamburger?: boolean;
  /** When true, adds bottom padding for the mobile bottom bar on the content area. */
  bottomBarPadding?: boolean;
  /** When true, hides every "Back to My Things" link (staff-only users have no My Things page). */
  hideBackLink?: boolean;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const rawPathname = usePathname();
  // usePathname keeps the /en or /fr prefix; the checks below expect /dashboard/...
  const pathname = (rawPathname ?? "").replace(/^\/(?:en|fr)(?=\/|$)/, "");
  const isInvitationBuilderRoute = /^\/dashboard\/events\/[^/]+\/invitation-page\/?$/.test(pathname);
  return (
    <div className="flex min-h-[calc(100vh-4rem)]">
      <AppSidebar
        groups={navGroups}
        navAriaLabel={`${entityLabel} navigation`}
        header={
          headerSlot ?? (
            <div className="px-3 pt-5 space-y-3">
              {!hideBackLink && (
                <Link href={backHref} className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back to My Things
                </Link>
              )}
              <div className="rounded-xl border border-border bg-muted/50 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{entityLabel}</p>
                <p className="mt-1 truncate text-sm font-bold text-foreground">{entityName}</p>
              </div>
            </div>
          )
        }
        footer={
          <div className="p-3">
            {!hideBackLink && <Link href={backHref} className="text-xs font-semibold text-muted-foreground hover:text-foreground">{backHref === "/dashboard" ? "← Back to Dashboard" : "← My Things"}</Link>}
          </div>
        }
      />
      <div className="min-w-0 flex-1 bg-background text-foreground">
        {/* Mobile header — hamburger hidden when bottom bar handles navigation */}
        {!hideHamburger ? (
          <div className={`${isInvitationBuilderRoute ? "relative" : "sticky top-14 sm:top-16"} z-30 flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-3 lg:hidden`}>
            {hideBackLink ? <span /> : (
              <Link href={backHref} className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground">
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
              </Link>
            )}
            <MobileHamburgerButton open={mobileOpen} onClick={() => setMobileOpen((v) => !v)} label={`Open ${entityLabel} menu`} />
          </div>
        ) : mobileHeaderSlot ? null : (
          /* Compact back link when no switcher slot and hamburger hidden */
          <div className="sticky top-14 sm:top-16 z-30 flex items-center gap-2 border-b border-border bg-card px-4 py-2.5 lg:hidden">
            <Link href={backHref} className="flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </Link>
          </div>
        )}
        {/* Switcher below header on mobile when provided (fundraiser/event selector) */}
        {mobileHeaderSlot ? <div className="border-b border-border bg-card px-3 py-2 lg:hidden">{mobileHeaderSlot}</div> : null}
        {/* Mobile drawer — only when hamburger is shown */}
        {!hideHamburger && (
          <MobileDrawer open={mobileOpen} onClose={() => setMobileOpen(false)} title={`${entityLabel} navigation`}>
            <div className="space-y-4">
              {!hideBackLink && (
                <Link href={backHref} onClick={() => setMobileOpen(false)} className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
                </Link>
              )}
              <SidebarNavList groups={navGroups} tone="light" ariaLabel={`${entityLabel} navigation`} />
            </div>
          </MobileDrawer>
        )}
        <div className={`w-full px-3 py-4 sm:px-5 lg:px-6${bottomBarPadding ? " pb-[calc(var(--bottom-bar-h)+1.5rem)] lg:pb-6" : ""}`}>{children}</div>
      </div>
    </div>
  );
}
