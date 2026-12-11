"use client";

/**
 * components/admin/AdminSidebar.tsx
 * Phase 2 admin shell navigation — collapsible desktop sidebar, mobile
 * top bar, and off-canvas drawer. All admin nav data lives here (moved out
 * of app/admin/layout.tsx so active states can use usePathname()).
 *
 * Collapse state persists in the `admin_sidebar` cookie (read server-side by
 * the layout for the initial render, so there is no flash on load).
 */

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import {
  IconLayoutDashboard as LayoutDashboard,
  IconChartBar as ChartBar,
  IconUsers as Users,
  IconBuilding as Building2,
  IconShoppingBag as ShoppingBag,
  IconCalendar as Calendar,
  IconHeartHandshake as HandHeart,
  IconHome as Home,
  IconGrid3x3 as Grid3x3,
  IconQuote as MessageSquareQuote,
  IconHeartHandshake as Handshake,
  IconCreditCard as CreditCard,
  IconSend as Send,
  IconMail as Mail,
  IconSettings as Settings,
  IconStar as Star,
  IconFileText as ScrollText,
  IconSparkles as Sparkles,
  IconShieldExclamation as ShieldAlert,
  IconRobot as Bot,
  IconClipboardList as ClipboardList,
  IconCheckbox as CheckSquare,
  IconFileText as FileText,
  IconActivity as Activity,
  IconBook as BookOpen,
  IconRadar as Radar,
  IconFlask2 as FlaskConical,
  IconCircleDot as CircleDot,
  IconBrain as Brain,
  IconArrowLeft as ArrowLeft,
  IconMenu2 as Menu,
  IconX as X,
  IconChevronLeft as ChevronLeft,
  IconChevronRight as ChevronRight,
} from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { ADMIN_SIDEBAR_COOKIE } from "./admin-sidebar-cookie";

/**
 * Tooltip for collapsed-rail icon links. Radix shows it on hover AND
 * keyboard focus. Rendered only when the rail is collapsed.
 */
function RailTip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" className="text-xs font-bold">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

type NavItem = {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
};

type NavGroup = {
  label: string;
  items: NavItem[];
};

/**
 * Single source of truth for admin navigation. NOTE: /admin/system/audit is
 * intentionally absent — no such route exists (dead link removed in Phase 2).
 */
export const adminNavGroups: NavGroup[] = [
  {
    label: "Dashboard",
    items: [
      { label: "Overview", href: "/admin", icon: LayoutDashboard },
      { label: "Analytics", href: "/admin/analytics", icon: ChartBar },
    ],
  },
  {
    label: "Users",
    items: [
      { label: "Users", href: "/admin/users", icon: Users },
      { label: "Organizations", href: "/admin/organizers", icon: Building2 },
    ],
  },
  {
    label: "Marketplace",
    items: [
      { label: "Events", href: "/admin/events", icon: Calendar },
      { label: "Fundraisers", href: "/admin/fundraisers", icon: HandHeart },
      { label: "Businesses", href: "/admin/businesses", icon: Building2 },
      { label: "Products", href: "/admin/products", icon: ShoppingBag },
      { label: "Articles", href: "/admin/articles", icon: ScrollText },
      { label: "Newsletter", href: "/admin/newsletter", icon: Mail },
    ],
  },
  {
    label: "CMS",
    items: [
      { label: "Homepage", href: "/admin/homepage", icon: Home },
      { label: "Categories", href: "/admin/homepage?tab=categories", icon: Grid3x3 },
      { label: "Testimonials", href: "/admin/homepage?tab=testimonials", icon: MessageSquareQuote },
      { label: "Sponsors", href: "/admin/homepage?tab=sponsors", icon: Handshake },
      { label: "Reviews", href: "/admin/reviews", icon: Star },
    ],
  },
  {
    label: "AI Studio",
    items: [
      { label: "Growth Studio", href: "/admin/ai", icon: Sparkles },
      { label: "Guard Rejections", href: "/admin/ai/rejections", icon: ShieldAlert },
      { label: "Visitor Guides", href: "/admin/visitor-guides", icon: BookOpen },
    ],
  },
  {
    label: "Workforce",
    items: [
      { label: "Command Center", href: "/admin/workforce", icon: CircleDot },
      { label: "Agents", href: "/admin/workforce/agents", icon: Bot },
      { label: "Tasks", href: "/admin/workforce/tasks", icon: ClipboardList },
      { label: "Approvals", href: "/admin/workforce/approvals", icon: CheckSquare },
      { label: "Reports", href: "/admin/workforce/reports", icon: FileText },
      { label: "Activity", href: "/admin/workforce/activity", icon: Activity },
      { label: "Knowledge", href: "/admin/workforce/knowledge", icon: BookOpen },
      { label: "Sentinel", href: "/admin/workforce/sentinel", icon: Radar },
      { label: "QA", href: "/admin/workforce/qa", icon: FlaskConical },
      { label: "Memory", href: "/admin/workforce/memory", icon: Brain },
      { label: "Office", href: "/admin/workforce/office", icon: Building2 },
    ],
  },
  {
    label: "Finance",
    items: [
      { label: "Payments", href: "/admin/payments", icon: CreditCard },
      { label: "Payouts", href: "/admin/finance/payouts", icon: Send },
    ],
  },
  {
    label: "System",
    items: [
      { label: "Settings", href: "/admin/settings", icon: Settings },
    ],
  },
];

/**
 * Homepage is the only nav area with per-tab links; its default tab is hero
 * (HomepageCmsTabs initial state). Tabbed homepage items match only when the
 * tabs agree (missing tab counts as the default); every other section keeps
 * its path-only match so list ?tab=/?status= filters never deactivate it.
 */
const HOMEPAGE_DEFAULT_TAB = "hero";

function isActiveLink(pathname: string, href: string, tab: string | null): boolean {
  const [path, query] = href.split("?");
  if (path === "/admin") return pathname === "/admin";
  if (!(pathname === path || pathname.startsWith(`${path}/`))) return false;
  if (path !== "/admin/homepage") return true;
  const itemTab = query ? new URLSearchParams(query).get("tab") : null;
  return (itemTab ?? HOMEPAGE_DEFAULT_TAB) === (tab ?? HOMEPAGE_DEFAULT_TAB);
}

function AdminNavStaticList({
  collapsed = false,
  onNavigate,
  pathname,
  tab,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
  pathname: string;
  tab: string | null;
}) {
  return (
    <nav className="flex-1 space-y-5" aria-label="Admin">
      {adminNavGroups.map((group) => (
        <div key={group.label}>
          {!collapsed && (
            <p className="mb-1 px-2.5 text-[11px] font-bold uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
              {group.label}
            </p>
          )}
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isActiveLink(pathname, item.href, tab);
              const link = (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  aria-label={collapsed ? item.label : undefined}
                  className={cn(
                    "flex min-h-10 items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
                    collapsed && "justify-center px-0",
                    active
                      ? "bg-[#c2410c]/10 text-[#c2410c] dark:bg-[#ea580c]/15 dark:text-[#fb923c]"
                      : "text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </Link>
              );
              if (collapsed) {
                return (
                  <RailTip key={item.href} label={item.label}>
                    {link}
                  </RailTip>
                );
              }
              return link;
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

/**
 * useSearchParams suspends under cacheComponents, so it lives behind a
 * Suspense boundary; the fallback renders pathname-only (tab unknown, which
 * matches exactly the default-tab homepage item and nothing else tabbed).
 */
function AdminNavWithTab({
  collapsed = false,
  onNavigate,
  pathname,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
  pathname: string;
}) {
  const tab = useSearchParams()?.get("tab") ?? null;
  return (
    <AdminNavStaticList
      collapsed={collapsed}
      onNavigate={onNavigate}
      pathname={pathname}
      tab={tab}
    />
  );
}

function AdminNavList({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname() ?? "/admin";
  return (
    <Suspense
      fallback={
        <AdminNavStaticList
          collapsed={collapsed}
          onNavigate={onNavigate}
          pathname={pathname}
          tab={null}
        />
      }
    >
      <AdminNavWithTab
        collapsed={collapsed}
        onNavigate={onNavigate}
        pathname={pathname}
      />
    </Suspense>
  );
}

function AdminBrand({ collapsed = false }: { collapsed?: boolean }) {
  const brand = (
    <Link
      href="/admin"
      aria-label="Admin Panel"
      className={cn(
        "mb-4 flex items-center gap-3 rounded-xl px-2 py-2",
        collapsed && "justify-center px-0"
      )}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-xs font-black text-white dark:bg-white dark:text-zinc-900">
        A
      </span>
      {!collapsed && (
        <span className="text-sm font-bold tracking-tight text-zinc-950 dark:text-zinc-100">Admin</span>
      )}
    </Link>
  );
  if (collapsed) return <RailTip label="Admin">{brand}</RailTip>;
  return brand;
}

function BackToDashboard({ collapsed = false }: { collapsed?: boolean }) {
  const link = (
    <Link
      href="/dashboard"
      aria-label="Back to Dashboard"
      className={cn(
        "mt-4 flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100",
        collapsed && "justify-center px-0"
      )}
    >
      <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {!collapsed && "Dashboard"}
    </Link>
  );
  if (collapsed) return <RailTip label="Dashboard">{link}</RailTip>;
  return link;
}

/**
 * Slim light desktop sidebar matching AppSidebar: 60px icon rail, expands to 260px
 * on hover or toggle to show full names.
 */
export function AdminSidebar({
  defaultCollapsed = false,
}: {
  defaultCollapsed?: boolean;
}) {
  const [pinnedExpanded, setPinnedExpanded] = useState(!defaultCollapsed);
  const [hovered, setHovered] = useState(false);
  const expanded = pinnedExpanded || hovered;
  const collapsed = !expanded;

  const toggle = useCallback(() => {
    const nextPinned = !pinnedExpanded;
    document.cookie = `${ADMIN_SIDEBAR_COOKIE}=${nextPinned ? "0" : "1"}; path=/; max-age=31536000; SameSite=Lax`;
    setPinnedExpanded(nextPinned);
  }, [pinnedExpanded]);

  return (
    <aside
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={cn(
        "group relative z-30 hidden h-[calc(100vh-4rem)] shrink-0 self-start flex-col border-r border-zinc-200 bg-white p-2.5 text-zinc-900 supports-[height:100dvh]:h-[calc(100dvh-4rem)] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 lg:flex",
        "sticky top-16",
        "transition-[width] duration-200 motion-reduce:transition-none",
        collapsed ? "w-[60px]" : "w-[260px]"
      )}
      aria-label="Admin sidebar"
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={!collapsed}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        className="absolute -right-3.5 top-1/2 z-40 hidden h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-500 opacity-0 shadow-sm transition-opacity duration-200 hover:text-zinc-900 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary group-hover:opacity-100 motion-reduce:transition-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 lg:flex [@media(hover:none)]:opacity-100"
      >
        {collapsed ? (
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        ) : (
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        )}
      </button>

      <TooltipProvider delayDuration={300}>
        <AdminBrand collapsed={collapsed} />
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain",
            collapsed
              ? "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              : "[scrollbar-width:thin] [scrollbar-color:#d4d4d8_transparent] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-300 dark:[&::-webkit-scrollbar-thumb]:bg-zinc-700"
          )}
        >
          <AdminNavList collapsed={collapsed} />
          <BackToDashboard collapsed={collapsed} />
        </div>
      </TooltipProvider>
    </aside>
  );
}

/**
 * Mobile (<lg) navigation: slim sticky bar with a menu button opening the
 * same nav as an off-canvas drawer.
 */
export function AdminMobileNav() {
  const [open, setOpen] = useState(false);
  const openDrawer = useCallback(() => setOpen(true), []);
  const closeDrawer = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open ]);

  return (
    <>
      <div className="sticky top-16 z-40 lg:hidden">
        <div className="flex h-14 items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-4 text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100">
          <button
            type="button"
            onClick={openDrawer}
            aria-expanded={open}
            aria-label="Open admin navigation"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <Link href="/admin" className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-xs font-black text-white dark:bg-white dark:text-zinc-900">
              A
            </span>
            <span className="text-sm font-bold text-zinc-950 dark:text-zinc-100">Admin</span>
          </Link>
          <Link
            href="/dashboard"
            className="ml-auto text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            ← Dashboard
          </Link>
        </div>
      </div>

      {/* Off-canvas drawer */}
      <div
        className={cn("fixed inset-0 z-50 lg:hidden", !open && "pointer-events-none")}
        aria-hidden={!open}
        inert={!open}
      >
        <div
          onClick={closeDrawer}
          className={cn(
            "absolute inset-0 bg-black/50 transition-opacity duration-200 motion-reduce:transition-none",
            open ? "opacity-100" : "opacity-0"
          )}
        />
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Admin navigation"
          className={cn(
            "absolute left-0 top-0 flex h-full w-72 flex-col overflow-y-auto overscroll-contain border-r border-zinc-200 bg-white p-3 text-zinc-900 shadow-2xl transition-transform duration-200 motion-reduce:transition-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100",
            "[scrollbar-width:thin] [scrollbar-color:#d4d4d8_transparent] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-300 dark:[&::-webkit-scrollbar-thumb]:bg-zinc-700",
            open ? "translate-x-0" : "-translate-x-full"
          )}
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-2.5 px-2.5 py-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-xs font-black text-white dark:bg-white dark:text-zinc-900">
                A
              </span>
              <span className="text-sm font-bold text-zinc-950 dark:text-zinc-100">Admin</span>
            </span>
            <button
              type="button"
              onClick={closeDrawer}
              aria-label="Close admin navigation"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <AdminNavList onNavigate={closeDrawer} />
          <BackToDashboard />
        </aside>
      </div>
    </>
  );
}
