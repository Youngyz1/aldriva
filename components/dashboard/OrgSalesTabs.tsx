"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconShoppingBag, IconBuildingStore, IconPackage } from "@tabler/icons-react";

export function OrgSalesTabs({
  organizerId,
  showShop = true,
  showPos = false,
  showInventory = true,
}: {
  organizerId: string;
  showShop?: boolean;
  showPos?: boolean;
  showInventory?: boolean;
}) {
  const rawPathname = usePathname();
  const pathname = (rawPathname ?? "").replace(/^\/(?:en|fr)(?=\/|$)/, "");
  const base = `/dashboard/org/${organizerId}`;

  const tabs = [
    ...(showShop
      ? [{ id: "shop", label: "Shop", href: `${base}/products`, icon: IconShoppingBag }]
      : []),
    ...(showPos
      ? [{ id: "pos", label: "POS", href: `${base}/pos`, icon: IconBuildingStore }]
      : []),
    ...(showInventory
      ? [{ id: "inventory", label: "Inventory", href: `${base}/inventory`, icon: IconPackage }]
      : []),
  ];

  if (tabs.length <= 1) return null;

  return (
    <div
      role="navigation"
      aria-label="Sales sections"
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
