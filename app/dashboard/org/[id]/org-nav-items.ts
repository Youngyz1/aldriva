import type { NavItem } from "@/components/nav/nav-active";
import type { Capability } from "@/lib/business-taxonomy";
import {
  getOrgNavModules,
  type OrgNavSignalCounts,
} from "@/lib/org-dashboard-modules";

export interface OrgNavOpts extends OrgNavSignalCounts {
  capabilities: Capability[];
  pendingRentalsCount?: number;
  canViewPos?: boolean;
}

const SERVICE_NAV_ORDER: Record<string, number> = {
  overview: 1,
  bookings: 2,
  services: 3,
  workforce: 4,
  sales: 5,
  website: 6,
  reviews: 7,
  analytics: 8,
  ai: 9,
  settings: 10,
};

export function getOrgNavItems(base: string, opts: OrgNavOpts): NavItem[] {
  const modules = getOrgNavModules(opts.capabilities, opts);

  const childrenByParent = new Map<string, NavItem[]>();
  for (const mod of modules) {
    if (!mod.parent) continue;
    const list = childrenByParent.get(mod.parent) ?? [];
    list.push({ label: mod.label, href: `${base}/${mod.hrefSuffix}`, icon: mod.icon });
    childrenByParent.set(mod.parent, list);
  }

  const hasServiceSignal =
    Boolean(opts.hasServiceRows) ||
    Boolean(opts.hasActiveServiceRows) ||
    opts.capabilities.includes("SERVICES") ||
    opts.capabilities.includes("BOOKINGS") ||
    opts.capabilities.includes("APPOINTMENTS");
  const hasMenuOrFleet =
    Boolean(opts.hasMenuRows) ||
    Boolean(opts.hasFleetRows) ||
    opts.capabilities.includes("MENU") ||
    opts.capabilities.includes("VEHICLES") ||
    opts.capabilities.includes("VEHICLE_RENTAL");
  const isServiceWorkspace = hasServiceSignal && !hasMenuOrFleet;

  if (isServiceWorkspace) {
    const hasInventory = modules.some((m) => m.key === "inventory");
    const hasSales = Boolean(opts.hasProducts) || Boolean(opts.canViewPos) || hasInventory;
    const salesHref = opts.hasProducts
      ? `${base}/products`
      : opts.canViewPos
      ? `${base}/pos`
      : `${base}/inventory`;

    const items: Array<{ order: number; item: NavItem }> = [];

    for (const mod of modules) {
      if (mod.parent) continue;
      if (mod.key === "shop" || mod.key === "inventory") continue;
      const children = childrenByParent.get(mod.key);
      items.push({
        order: SERVICE_NAV_ORDER[mod.key] ?? 50,
        item: {
          label: mod.label,
          href: `${base}/${mod.hrefSuffix}`,
          icon: mod.icon,
          ...(children ? { children } : {}),
        },
      });
    }

    if (hasSales) {
      items.push({
        order: SERVICE_NAV_ORDER.sales,
        item: {
          label: "Sales",
          href: salesHref,
          icon: "Store",
          matchPrefixes: [`${base}/products`, `${base}/pos`, `${base}/inventory`],
        },
      });
    }

    items.sort((a, b) => a.order - b.order);
    return items.map((entry) => entry.item);
  }

  const items: NavItem[] = modules
    .filter((mod) => !mod.parent)
    .map((mod) => {
      const isRentals = mod.key === "rentals";
      const children = childrenByParent.get(mod.key);
      return {
        label: mod.label,
        href: `${base}/${mod.hrefSuffix}`,
        icon: mod.icon,
        badge: isRentals && opts.pendingRentalsCount && opts.pendingRentalsCount > 0 ? opts.pendingRentalsCount : undefined,
        settingsHref: isRentals ? `${base}/rentals/settings` : undefined,
        ...(children ? { children } : {}),
      };
    });
  if (opts.hasMenuRows || opts.capabilities.includes("MENU")) {
    items.push({ label: "Kitchen", href: `${base}/kitchen`, icon: "ChefHat" });
  }
  return items;
}

export function getFullOrgNavItems(base: string, opts: OrgNavOpts): NavItem[] {
  const items = getOrgNavItems(base, opts);
  const hasServiceSignal =
    Boolean(opts.hasServiceRows) ||
    Boolean(opts.hasActiveServiceRows) ||
    opts.capabilities.includes("SERVICES") ||
    opts.capabilities.includes("BOOKINGS") ||
    opts.capabilities.includes("APPOINTMENTS");
  const hasMenuOrFleet =
    Boolean(opts.hasMenuRows) ||
    Boolean(opts.hasFleetRows) ||
    opts.capabilities.includes("MENU") ||
    opts.capabilities.includes("VEHICLES") ||
    opts.capabilities.includes("VEHICLE_RENTAL");
  if (hasServiceSignal && !hasMenuOrFleet) {
    // Sales tab already covers Shop, POS, and Inventory for service businesses.
    return items;
  }
  if (opts.hasMenuRows || opts.capabilities.includes("MENU")) {
    items.push({ label: "Tables & QR", href: `${base}/tables`, icon: "Qrcode" });
  }
  if (opts.canViewPos) {
    items.push({ label: "POS", href: `${base}/pos`, icon: "Store" });
  }
  return items;
}
