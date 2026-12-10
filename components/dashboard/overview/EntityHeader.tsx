"use client";

/**
 * components/dashboard/overview/EntityHeader.tsx
 *
 * Sticky 48px workspace header.
 * docs/design/dashboard-overview/04-components.md §1 and 01 §1.1.
 */

import React, { useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  IconRotateClockwise as RotateCw,
  IconPlus as Plus,
} from "@tabler/icons-react";
import Link from "next/link";
import { PeriodSelector } from "./PeriodSelector";
import type { PeriodKind } from "@/lib/dashboard/date-range";

export interface BusinessItem {
  id: string;
  name: string;
  type?: string;
}

export interface EntityHeaderProps {
  name: string;
  subtitle?: string;
  statusBadge?: string;
  currentPeriod: PeriodKind;
  timezone: string;
  from?: string;
  to?: string;
  businesses?: BusinessItem[];
  selectedBusinessId?: string;
  onBusinessSelect?: (id: string) => void;
  pageTitle?: string;
  foodOverview?: boolean;
  statusTone?: "open" | "closed" | "neutral";
  primaryAction?: { href: string; label: string };
  refreshLabel?: string;
  className?: string;
}

export function EntityHeader({
  name,
  subtitle,
  statusBadge,
  currentPeriod,
  timezone,
  from,
  to,
  pageTitle,
  foodOverview = false,
  statusTone = "neutral",
  primaryAction,
  refreshLabel = "Refresh overview",
  className = "",
}: EntityHeaderProps) {
  const router = useRouter();
  const [isRefreshing, startTransition] = useTransition();

  function handleManualRefresh() {
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <div
      className={`${foodOverview
        ? "sticky top-14 sm:top-16 z-[var(--z-sticky)] border-b border-border bg-background px-4 py-3 sm:py-2"
        : "sticky top-14 sm:top-16 z-[var(--z-sticky)] min-h-[48px] bg-white/95 backdrop-blur-xs border-b border-zinc-200/80 px-4"
      } ${foodOverview ? "flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between" : "flex items-center justify-between gap-3"} ${className}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className={`${foodOverview ? "text-2xl sm:text-3xl font-semibold tracking-tight text-foreground" : "text-[15px] font-bold text-zinc-950"} truncate max-w-[220px] sm:max-w-xs`}>
              {pageTitle ?? name}
            </h1>
            {!foodOverview && statusBadge && (
              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 shrink-0">
                {statusBadge}
              </span>
            )}
          </div>
          {foodOverview ? (
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className="truncate">{name}</span>
              {statusBadge && (
                <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium ${
                  statusTone === "open"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : statusTone === "closed"
                    ? "border-border bg-muted text-muted-foreground"
                    : "border-border bg-card text-muted-foreground"
                }`}>
                  {statusBadge}
                </span>
              )}
            </div>
          ) : subtitle && (
            <p className="text-[11px] font-medium text-zinc-400 truncate">
              {subtitle}
            </p>
          )}
        </div>
      </div>

      <div className={`flex shrink-0 flex-wrap items-center gap-2 ${foodOverview ? "sm:justify-end" : ""}`}>
        <PeriodSelector
          currentPeriod={currentPeriod}
          timezone={timezone}
          from={from}
          to={to}
        />

        {foodOverview && primaryAction && (
          <Link
            href={primaryAction.href}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-foreground px-4 text-sm font-semibold text-background transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{primaryAction.label}</span>
          </Link>
        )}

        <button
          type="button"
          onClick={handleManualRefresh}
          disabled={isRefreshing}
          aria-label={refreshLabel}
          className={`${foodOverview ? "border-border bg-card text-foreground hover:bg-muted" : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50"} h-10 w-10 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border transition active:scale-95 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2`}
          title={refreshLabel}
        >
          <RotateCw
            className={`h-4 w-4 ${isRefreshing ? "animate-spin text-brand-700" : ""}`}
          />
        </button>
      </div>
    </div>
  );
}
