"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconHeart, IconUsers, IconSettings, IconHeartHandshake } from "@tabler/icons-react";

export type FundraiserSectionTabGroup = "donations" | "settings";

export function FundraiserSectionTabs({
  fundraiserId,
  group,
}: {
  fundraiserId: string;
  group: FundraiserSectionTabGroup;
}) {
  const rawPathname = usePathname();
  const pathname = (rawPathname ?? "").replace(/^\/(?:en|fr)(?=\/|$)/, "");
  const base = `/dashboard/fundraisers/${fundraiserId}`;

  const tabs =
    group === "donations"
      ? [
          { id: "donations", label: "Donations", href: `${base}/donations`, icon: IconHeart },
          { id: "donors", label: "Donors", href: `${base}/donors`, icon: IconUsers },
        ]
      : [
          { id: "settings", label: "Settings", href: `${base}/settings`, icon: IconSettings },
          { id: "beneficiaries", label: "Beneficiaries", href: `${base}/beneficiaries`, icon: IconHeartHandshake },
        ];

  return (
    <div
      role="navigation"
      aria-label={group === "donations" ? "Donations and donors" : "Settings and beneficiaries"}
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
