"use client";

import Link from "next/link";
import { useLocale } from "next-intl";
import { IconShoppingBag as ShoppingBag, IconCurrencyDollar as DollarSign, IconBuildingStore as Store, IconCalendarCheck as CalendarCheck } from "@tabler/icons-react";
import { formatMoney } from "@/lib/money";
import type { TodayMetrics } from "@/lib/overview-types";
import { CountUpMetric } from "./CountUpMetric";

export interface TodayStripProps {
  metrics: TodayMetrics;
  organizerId: string;
}

export function TodayStrip({ metrics, organizerId }: TodayStripProps) {
  const locale = useLocale();
  const salesByCurrency = metrics.salesByCurrency?.length
    ? metrics.salesByCurrency
    : [{ currency: metrics.currency, total: metrics.salesTotal, paid: metrics.paidTotal, toCollect: metrics.toCollectTotal }];

  return (
    <section aria-labelledby="today-heading" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 id="today-heading" className="text-sm font-semibold text-muted-foreground">
          Today · {metrics.timeZone}
        </h2>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
            metrics.isOpen
              ? "border-success/30 bg-success/10 text-success"
              : "border-border bg-muted text-muted-foreground"
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              metrics.isOpen ? "bg-success animate-pulse" : "bg-muted-foreground"
            }`}
            aria-hidden="true"
          />
          {metrics.hoursBadgeText}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {/* Orders Today Card */}
        <Link
          href={`/dashboard/org/${organizerId}/orders`}
          className="group flex items-center gap-4 rounded-[22px] border border-border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-muted/30 sm:p-5"
        >
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted text-primary transition-transform group-hover:scale-105">
            <ShoppingBag className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-2xl font-semibold text-foreground tabular-nums">
              <CountUpMetric value={metrics.ordersCount} format="count" />
            </p>
            <p className="text-sm text-muted-foreground">
              Orders placed today
            </p>
          </div>
        </Link>

        {/* Orders Value Today Card (with paid vs to-collect split) */}
        <div className="flex flex-col justify-between rounded-[22px] border border-border bg-card p-4 sm:p-5">
          <div className="flex items-center gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted text-primary">
              <DollarSign className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-muted-foreground">
                Orders value today
              </p>
              <ul className="mt-1 grid gap-1">
                {salesByCurrency.map((entry) => (
                  <li key={entry.currency} className="flex min-w-0 items-baseline justify-between gap-2">
                    <span className="shrink-0 text-xs font-medium text-muted-foreground">{entry.currency}</span>
                    <span className="truncate text-xl font-semibold tabular-nums text-foreground">
                      <CountUpMetric value={entry.total} format="money" currency={entry.currency} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {salesByCurrency.some((entry) => entry.total > 0) && (
            <div className="mt-3 grid gap-1 border-t border-border pt-2.5 text-xs text-muted-foreground">
              {salesByCurrency.map((entry) => (
                <p key={entry.currency} className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                  <span>{entry.currency} · Paid: <strong className="font-medium text-foreground tabular-nums">{formatMoney(entry.paid, entry.currency, locale)}</strong></span>
                  <span>To collect: <strong className="font-medium text-foreground tabular-nums">{formatMoney(entry.toCollect, entry.currency, locale)}</strong></span>
                </p>
              ))}
            </div>
          )}
        </div>

        {/* Business Hours Card */}
        <div className="flex items-center gap-4 rounded-[22px] border border-border bg-card p-4 sm:col-span-2 sm:p-5 lg:col-span-1">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Store className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground leading-snug">
              {metrics.isOpen ? "Open for orders" : "Currently closed"}
            </p>
            <p className="text-sm text-muted-foreground mt-0.5 truncate">
              {metrics.hoursBadgeText}
            </p>
          </div>
        </div>

        {/* Upcoming Tables Today Card (reservations module only) */}
        {metrics.reservationsToday !== undefined && (
          <Link
            href={`/dashboard/org/${organizerId}/reservations`}
            className="group flex items-center gap-4 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-muted/30 sm:p-5"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted text-primary transition-transform group-hover:scale-105">
              <CalendarCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-2xl font-semibold text-foreground tabular-nums">
                <CountUpMetric value={metrics.reservationsToday} format="count" />
              </p>
              <p className="text-sm text-muted-foreground">
                Upcoming tables today
              </p>
            </div>
          </Link>
        )}
      </div>
    </section>
  );
}
