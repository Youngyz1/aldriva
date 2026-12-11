"use client";

/**
 * components/dashboard/overview/AttentionCard.tsx
 *
 * Single grouped attention card replacing AttentionStrip.
 * docs/design/dashboard-overview/04-components.md §5 and 01 §1.2.
 */

import React, { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  IconChevronRight as ChevronRight,
  IconAlertCircle as AlertCircle,
  IconClock as Clock,
  IconShieldExclamation as ShieldAlert,
  IconFilePencil as FileEdit,
} from "@tabler/icons-react";
import type { AttentionItem } from "@/lib/overview-types";

export interface AttentionCardItem {
  id: string;
  tone: "critical" | "warning" | "info";
  title: string;
  detail?: string;
  href: string;
  icon?: React.ComponentType<{ className?: string }>;
}

export interface AttentionCardProps {
  items: AttentionItem[];
  organizerId: string;
  max?: number;
}

const TONE_CLASSES: Record<
  "critical" | "warning" | "info",
  { border: string; text: string; bg: string }
> = {
  critical: {
    border: "border-l-red-600",
    text: "text-red-700 dark:text-red-300",
    bg: "bg-red-50 dark:bg-red-950/40",
  },
  warning: {
    border: "border-l-amber-500",
    text: "text-amber-800 dark:text-amber-300",
    bg: "bg-amber-50 dark:bg-amber-950/40",
  },
  info: {
    border: "border-l-blue-500",
    text: "text-blue-700 dark:text-blue-300",
    bg: "bg-blue-50 dark:bg-blue-950/40",
  },
};

function resolveItemTone(priority: AttentionItem["priority"]): "critical" | "warning" | "info" {
  if (priority === "high") return "critical";
  if (priority === "info") return "info";
  return "warning";
}

function resolveItemIcon(kind: AttentionItem["kind"]) {
  if (kind === "pending_orders" || kind === "overdue_orders" || kind === "pending_reservations") {
    return Clock;
  }
  if (kind === "approval_pending" || kind === "approval_rejected" || kind === "approval_archived") {
    return ShieldAlert;
  }
  if (kind === "unpublished_changes") {
    return FileEdit;
  }
  return AlertCircle;
}

function resolveItemHref(href: string | undefined, organizerId: string): string {
  if (!href) return `/dashboard/org/${organizerId}/overview`;
  return href
    .replace("ORDERS_PATH", `${organizerId}/orders`)
    .replace("RESERVATIONS_PATH", `${organizerId}/reservations`)
    .replace("BUILDER_PATH", `${organizerId}/website/builder`)
    .replace("SETTINGS_PATH", `${organizerId}/settings`);
}

export function AttentionCard({ items, organizerId, max = 3 }: AttentionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const t = useTranslations("Overview.attentionCard");

  if (!items || items.length === 0) return null;

  const visibleItems = expanded ? items : items.slice(0, max);
  const hasMore = items.length > max && !expanded;

  return (
    <section
      role="status"
      aria-live="polite"
      aria-label={t("ariaLabel")}
      className="overflow-hidden rounded-[22px] border border-border bg-card text-card-foreground"
    >
      <div className="flex items-center justify-between border-b border-border bg-muted/50 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden="true" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
            {t("title")}
          </h2>
        </div>
        <span className="inline-flex items-center justify-center rounded-full bg-foreground px-2 py-0.5 text-xs font-bold text-background">
          {items.length}
        </span>
      </div>

      <div className="divide-y divide-border">
        {visibleItems.map((item) => {
          const tone = resolveItemTone(item.priority);
          const toneStyle = TONE_CLASSES[tone];
          const Icon = resolveItemIcon(item.kind);
          const href = resolveItemHref(item.href, organizerId);

          return (
            <Link
              key={item.id}
              href={href}
              className={`group flex min-h-[56px] items-center justify-between gap-3 border-l-4 px-4 py-3 transition hover:bg-muted ${toneStyle.border}`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`h-7 w-7 rounded-md shrink-0 flex items-center justify-center ${toneStyle.bg} ${toneStyle.text}`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-semibold text-foreground sm:text-[15px]">
                    {item.title}
                  </p>
                  {item.description && (
                    <p className="truncate text-[12px] text-muted-foreground sm:text-[13px]">
                      {item.description}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {item.actionLabel && (
                  <span className="hidden text-xs font-bold text-muted-foreground group-hover:text-foreground sm:inline">
                    {item.actionLabel}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:text-foreground" />
              </div>
            </Link>
          );
        })}
      </div>

      {hasMore && (
        <div className="border-t border-border bg-muted/30 px-4 py-2.5 text-center">
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-xs font-bold text-primary transition hover:opacity-80"
          >
            {t("seeAll", { count: items.length })}
          </button>
        </div>
      )}
    </section>
  );
}
