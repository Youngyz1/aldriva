import Link from "next/link";
import { getLocale, getTranslations } from 'next-intl/server';
import AppSidebar from "@/components/nav/AppSidebar";
import { dashboardNavGroups } from "./nav-items";
import { getDashboardContext } from "@/lib/dashboard-context";
import { createSupabaseServer } from "@/lib/supabase-server";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { getRolesAccess } from "@/lib/staff/roles-access-server";

export default async function DashboardSidebar() {
  const t = await getTranslations('Dashboard');
  const locale = await getLocale();
  const fr = locale === 'fr';
  const ctx = await getDashboardContext();

  // Staff-only sidebar: hide links the role cannot use. Security is enforced by
  // each page's own server guard (see report).
  let staffOnlyNav: { label: string; href: string; icon: string; exact?: boolean }[] | null = null;
  if (ctx && ctx.organizers.length === 0) {
    const supabase = await createSupabaseServer();
    const [{ count: bizCount }, { data: staffRows }] = await Promise.all([
      supabase.from("businesses").select("id", { count: "exact", head: true }).eq("owner_id", ctx.user.id),
      supabase
        .from("staff_members")
        .select("business_id")
        .eq("auth_user_id", ctx.user.id)
        .eq("status", "active")
        .limit(1),
    ]);
    const businessId = staffRows?.[0]?.business_id as string | undefined;
    const isStaffOnly = (bizCount ?? 0) === 0 && !!businessId;
    if (isStaffOnly && businessId) {
      let canPos = false;
      let canRoles = false;
      try {
        const [pos, roles] = await Promise.all([
          getPosAccess(businessId),
          getRolesAccess(businessId, false),
        ]);
        canPos = pos.canView;
        canRoles = roles.canView;
      } catch {
        canPos = false;
        canRoles = false;
      }
      // Keep every personal link (own data). Hide only business/creator tools the
      // staff-only user cannot use. Server guards remain authoritative.
      const items: { label: string; href: string; icon: string; exact?: boolean }[] = [
        { label: t('title'), href: "/dashboard", icon: "LayoutDashboard", exact: true },
        { label: t('myDonations'), href: "/dashboard/donations", icon: "Heart" },
        { label: t('myTickets'), href: "/events/my-tickets", icon: "CalendarCheck" },
        { label: t('messages'), href: "/dashboard/messages", icon: "Mail" },
      ];
      if (canPos) items.push({ label: fr ? "Caisse (POS)" : "POS", href: `/dashboard/businesses/${businessId}/pos`, icon: "Store" });
      // Staff area is reachable by any active staff member (server guard: assertCanAccessBusinessStaffArea).
      items.push({ label: fr ? "Personnel" : "Staff", href: `/dashboard/businesses/${businessId}/staff`, icon: "UserCog" });
      // "My profile" (own record, read-only) - server guard: assertCanAccessBusinessStaffArea + RLS self-read.
      items.push({ label: fr ? "Mon profil" : "My profile", href: `/dashboard/businesses/${businessId}/my-profile`, icon: "User" });
      // "My assignments" (own record) - server guard: assertCanAccessBusinessStaffArea + RLS.
      items.push({ label: fr ? "Mes affectations" : "My assignments", href: `/dashboard/businesses/${businessId}/my-assignments`, icon: "ClipboardList" });
      if (canRoles) items.push({ label: fr ? "Rôles" : "Roles", href: `/dashboard/businesses/${businessId}/roles`, icon: "Shield" });
      items.push({ label: t('settings'), href: "/dashboard/settings", icon: "Settings" });
      staffOnlyNav = items;
    }
  }

  const translatedGroups = staffOnlyNav
    ? [{ items: staffOnlyNav }]
    : dashboardNavGroups.map(group => ({
        ...group,
        items: group.items.map(item => {
          // Map known labels to Dashboard translations, fallback to original
          const keyMap: Record<string, string> = {
            'Dashboard': t('title'),
            'Events': t('events'),
            'My Donations': t('myDonations'),
            'My Tickets': t('myTickets'),
            'Campaigns': t('campaigns'),
            'Businesses': t('businesses'),
            'Articles': t('articles'),
            'Products': t('products'),
            'Analytics': t('analytics'),
            'Messages': t('messages'),
            'My Organizers': t('myOrganizers'),
            'Settings': t('settings'),
          };
          return { ...item, label: keyMap[item.label] ?? item.label };
        })
      }));

  const isStaffOnly = staffOnlyNav !== null;
  return (
    <AppSidebar
      groups={translatedGroups}
      navAriaLabel="Dashboard navigation"
      header={
        <div className="px-3 pt-5 space-y-2">
          <Link href="/" className="mb-1 flex items-center gap-3 px-2">
            <span className="text-lg font-black text-zinc-900">Aldriva</span>
          </Link>
          {!isStaffOnly && (
            <Link
              href="/dashboard/create"
              className="block rounded-xl bg-brand-700 px-3 py-2.5 text-center text-sm font-black text-white transition hover:bg-brand-800"
            >
              + {t('createNew')}
            </Link>
          )}
        </div>
      }
      footer={
        <div className="p-3">
          <Link
            href="/about"
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-900"
          >
            {t('helpSupport')}
          </Link>
        </div>
      }
    />
  );
}
