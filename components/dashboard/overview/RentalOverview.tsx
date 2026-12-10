"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useLocale } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import {
  IconArrowDown,
  IconArrowRight,
  IconArrowUp,
  IconCalendarClock,
  IconCar,
  IconChartBar,
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconGlobe,
  IconPlus,
  IconSettings,
  IconStar,
} from "@tabler/icons-react";
import { formatMoney } from "@/lib/money";
import { vehicleLabel } from "@/lib/vehicle-label";
import type { AttentionItem } from "@/lib/overview-types";
import { AttentionCard } from "./AttentionCard";
import { CountUpMetric } from "./CountUpMetric";
import { SetupBanner, type SetupStep } from "./SetupBanner";

export interface RentalCurrencyMetric {
  currency: string;
  current: number;
  previous: number;
  series?: number[];
}

export interface RentalCurrencyAmount {
  currency: string;
  amount: number;
}

export interface RentalDailySeries {
  currency: string;
  values: number[];
}

export interface RentalQueueItem {
  id: string;
  bookingNumber: string;
  customerName: string;
  startsAt: string;
  endsAt: string;
  status: string;
  isOverdue: boolean;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  vehiclePlate?: string | null;
}

export interface RentalOverviewProps {
  organizerId: string;
  businessName: string;
  timezone: string;
  periodRangeLabel: string;
  attentionItems: AttentionItem[];
  checklistSteps: SetupStep[];
  canManage: boolean;
  hasReviewsFeature: boolean;
  websiteSlug: string | null;
  websitePublished: boolean;
  revenueMetrics: RentalCurrencyMetric[];
  fleetSize: number;
  availableNow: number;
  outOnRental: number;
  maintenanceCount: number;
  pendingCount: number;
  pickupsTodayCount: number;
  returnsTodayCount: number;
  utilization: number;
  outstandingBalances: RentalCurrencyAmount[];
  outOnRentalSeries: number[];
  days: string[];
  revenue7dByCurrency: RentalDailySeries[];
  revenueToday: RentalCurrencyAmount[];
  revenueYesterday: RentalCurrencyAmount[];
  revenue7d: RentalCurrencyAmount[];
  revenueThisMonth: RentalCurrencyAmount[];
  methodBreakdown: Array<{ method: string; currency: string; amount: number }>;
  bookingsCreatedInPeriod: number;
  pickupsInPeriod: number;
  returnsInPeriod: number;
  todayPickups: RentalQueueItem[];
  todayReturns: RentalQueueItem[];
}

type TileTone = "orange" | "dark" | "neutral";

const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  card_offline: "Card terminal",
  mobile_money: "Mobile money",
  stripe: "Card online",
};

function methodLabel(method: string): string {
  return METHOD_LABEL[method] ?? "Other";
}

function DeltaLabel({
  current,
  previous,
  tone = "neutral",
}: {
  current: number;
  previous: number;
  tone?: TileTone;
}) {
  const locale = useLocale();
  if (!Number.isFinite(previous) || previous <= 0 || !Number.isFinite(current)) {
    return null;
  }

  const pctChange = ((current - previous) / previous) * 100;
  const isDown = pctChange < 0;
  const isUp = pctChange > 0;
  const formattedPct = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(Math.abs(pctChange));

  const pillClasses = tone === "orange"
    ? "bg-white/20 text-white"
    : tone === "dark"
    ? isUp
      ? "bg-emerald-500/20 text-emerald-300"
      : isDown
      ? "bg-red-500/20 text-red-300"
      : "bg-white/10 text-zinc-300"
    : isUp
    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
    : isDown
    ? "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300"
    : "bg-muted text-muted-foreground";

  const mutedClasses = tone === "neutral" ? "text-muted-foreground" : "text-current/75";

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs">
      <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${pillClasses}`}>
        {isDown ? (
          <IconArrowDown className="h-3 w-3" aria-hidden="true" />
        ) : (
          <IconArrowUp className="h-3 w-3" aria-hidden="true" />
        )}
        <span>{formattedPct}%</span>
      </span>
      <span className={mutedClasses}>vs previous period</span>
    </span>
  );
}

function MiniSpark({ values, tone }: { values: number[]; tone: TileTone }) {
  const id = useId().replace(/:/g, "");
  const reduceMotion = useReducedMotion();
  const pts = values.length >= 2 ? values : [0, ...values];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const range = max - min;
  const xy = pts.map((v, i) => {
    const x = 4 + (i * 76) / Math.max(pts.length - 1, 1);
    const y = range > 0 ? 34 - ((v - min) / range) * 26 : 32;
    return [x, y] as const;
  });
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const end = xy[xy.length - 1] ?? [80, 32];

  const strokeColor = tone === "orange"
    ? "#ffffff"
    : tone === "dark"
    ? "#fb923c"
    : "var(--primary)";
  const dotFill = tone === "orange"
    ? "var(--primary)"
    : tone === "dark"
    ? "#09090b"
    : "var(--card)";

  return (
    <svg viewBox="0 0 84 40" className="h-10 w-[76px] shrink-0 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}g`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={strokeColor} stopOpacity={tone === "orange" ? 0.35 : 0.25} />
          <stop offset="1" stopColor={strokeColor} stopOpacity={0} />
        </linearGradient>
      </defs>
      <motion.path
        d={`${line} L80 40 L4 40 Z`}
        fill={`url(#${id}g)`}
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.5, delay: 0.2 }}
      />
      <motion.path
        d={line}
        fill="none"
        stroke={strokeColor}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={reduceMotion ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
      />
      <motion.circle
        cx={end[0]}
        cy={end[1]}
        r={3}
        fill={dotFill}
        stroke={strokeColor}
        strokeWidth={2}
        initial={reduceMotion ? false : { scale: 0 }}
        animate={{ scale: 1 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.35, delay: 0.5 }}
      />
    </svg>
  );
}

function MiniBars({ values, tone }: { values: number[]; tone: TileTone }) {
  const reduceMotion = useReducedMotion();
  const pts = values.length > 0 ? values : [0, 0, 0, 0, 0, 0, 0];
  const max = Math.max(...pts, 0);

  const trackClass = tone === "orange"
    ? "bg-white/15"
    : tone === "dark"
    ? "bg-white/10"
    : "bg-muted";
  const barClass = tone === "orange"
    ? "bg-white/85"
    : tone === "dark"
    ? "bg-brand-400"
    : "bg-primary/75";
  const lastBarClass = tone === "orange"
    ? "bg-white"
    : tone === "dark"
    ? "bg-brand-300"
    : "bg-primary";

  return (
    <span className="flex h-10 shrink-0 items-stretch gap-1" aria-hidden="true">
      {pts.map((v, i) => {
        const pct = max > 0 ? Math.max(v > 0 ? 14 : 0, Math.round((v / max) * 100)) : 0;
        return (
          <span key={i} className={`relative w-2 overflow-hidden rounded-[4px] ${trackClass}`}>
            <motion.span
              className={`absolute inset-x-0 bottom-0 rounded-[4px] ${i === pts.length - 1 ? lastBarClass : barClass}`}
              initial={reduceMotion ? { height: `${pct}%` } : { height: "0%" }}
              animate={{ height: `${pct}%` }}
              transition={reduceMotion ? { duration: 0 } : { duration: 0.55, delay: 0.1 + i * 0.04 }}
            />
          </span>
        );
      })}
    </span>
  );
}

function RevenueSevenDayCard({
  days,
  revenue7dByCurrency,
  revenueToday,
  revenueYesterday,
  revenue7d,
  revenueThisMonth,
  revenueThisPeriod,
  methodBreakdown,
  timezone,
}: {
  days: string[];
  revenue7dByCurrency: RentalDailySeries[];
  revenueToday: RentalCurrencyAmount[];
  revenueYesterday: RentalCurrencyAmount[];
  revenue7d: RentalCurrencyAmount[];
  revenueThisMonth: RentalCurrencyAmount[];
  revenueThisPeriod: RentalCurrencyMetric[];
  methodBreakdown: Array<{ method: string; currency: string; amount: number }>;
  timezone: string;
}) {
  const locale = useLocale();
  const reduceMotion = useReducedMotion();
  const [selectedDay, setSelectedDay] = useState(Math.max(days.length - 1, 0));
  const transition = reduceMotion
    ? { duration: 0 }
    : { duration: 0.45, ease: [0.22, 1, 0.36, 1] as const };

  const weekdayFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }),
    [locale]
  );
  const dayNumberFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: "numeric", timeZone: "UTC" }),
    [locale]
  );

  const seriesList = revenue7dByCurrency.length > 0
    ? revenue7dByCurrency
    : [{ currency: "", values: days.map(() => 0) }];

  const periodAmountFor = (currency: string) =>
    revenueThisPeriod.find((entry) => entry.currency === currency)?.current ?? 0;

  return (
    <section className="rounded-[22px] border border-border bg-card p-4 sm:p-5 text-card-foreground space-y-5" aria-labelledby="rental-revenue-7d-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <IconChartBar className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 id="rental-revenue-7d-title" className="text-base font-semibold text-foreground">
              Revenue (last 7 days)
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">Daily net rental revenue · {timezone}</p>
        </div>
      </div>

      <div className="space-y-4">
        {seriesList.map((series) => {
          const max = Math.max(...series.values, 0);
          const currentValue = series.values[selectedDay] ?? 0;
          return (
            <div key={series.currency || "none"} className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium text-muted-foreground">
                  {series.currency ? `${series.currency} revenue` : "No payments recorded"}
                </p>
                <p className="text-sm font-semibold tabular-nums text-foreground">
                  {series.currency ? formatMoney(currentValue, series.currency, locale) : "—"}
                </p>
              </div>
              <div className="relative">
                <motion.span
                  className="pointer-events-none absolute inset-y-0 left-0 rounded-lg border border-primary/30 bg-primary/5 dark:bg-primary/10"
                  style={{ width: `${100 / Math.max(days.length, 1)}%` }}
                  animate={{ left: `${selectedDay * (100 / Math.max(days.length, 1))}%` }}
                  transition={transition}
                  aria-hidden="true"
                />
                <div className="relative grid grid-cols-7 gap-1">
                  {days.map((dateKey, index) => {
                    const amount = series.values[index] ?? 0;
                    const height = max > 0 ? Math.max(amount > 0 ? 6 : 1, (amount / max) * 100) : 1;
                    const date = new Date(`${dateKey}T12:00:00.000Z`);
                    const isSelected = index === selectedDay;
                    return (
                      <button
                        key={dateKey}
                        type="button"
                        onClick={() => setSelectedDay(index)}
                        className="group flex flex-col items-center gap-1.5 rounded-lg py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <div className="flex h-24 w-full items-end justify-center px-1">
                          <motion.div
                            className={`w-full max-w-[26px] rounded-t-md ${
                              isSelected ? "bg-primary" : "bg-primary/35 group-hover:bg-primary/60"
                            }`}
                            initial={reduceMotion ? { height: `${height}%` } : { height: "0%" }}
                            animate={{ height: `${height}%` }}
                            transition={transition}
                          />
                        </div>
                        <span className={`text-[11px] leading-none ${isSelected ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
                          {weekdayFormatter.format(date)}
                        </span>
                        <span className={`text-[10px] leading-none tabular-nums ${isSelected ? "font-semibold text-primary" : "text-muted-foreground"}`}>
                          {dayNumberFormatter.format(date)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Compact fixed-window strip */}
      <div className="grid grid-cols-2 gap-3 border-t border-border pt-4 sm:grid-cols-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Today</p>
          {revenueToday.map((entry) => (
            <p key={entry.currency} className="mt-1 text-sm font-semibold tabular-nums text-foreground">
              {entry.currency}: {formatMoney(entry.amount, entry.currency, locale)}
            </p>
          ))}
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Yesterday</p>
          {revenueYesterday.map((entry) => (
            <p key={entry.currency} className="mt-1 text-sm font-semibold tabular-nums text-foreground">
              {entry.currency}: {formatMoney(entry.amount, entry.currency, locale)}
            </p>
          ))}
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Last 7 days</p>
          {revenue7d.map((entry) => (
            <p key={entry.currency} className="mt-1 text-sm font-semibold tabular-nums text-foreground">
              {entry.currency}: {formatMoney(entry.amount, entry.currency, locale)}
            </p>
          ))}
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">This month</p>
          {revenueThisMonth.map((entry) => (
            <p key={entry.currency} className="mt-1 text-sm font-semibold tabular-nums text-foreground">
              {entry.currency}: {formatMoney(entry.amount, entry.currency, locale)}
            </p>
          ))}
        </div>
      </div>

      {/* Payment method breakdown */}
      {methodBreakdown.length > 0 && (
        <div className="space-y-2 border-t border-border pt-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">By payment method</p>
          {methodBreakdown.map((entry) => {
            const periodAmount = periodAmountFor(entry.currency);
            const widthPct = periodAmount > 0 ? Math.min(100, Math.round((Math.abs(entry.amount) / Math.max(periodAmount, 1)) * 100)) : 0;
            return (
              <div key={`${entry.currency}-${entry.method}`} className="flex items-center gap-3 text-xs">
                <span className="w-28 shrink-0 font-medium text-foreground">{methodLabel(entry.method)}</span>
                <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${widthPct}%` }} />
                </div>
                <span className="shrink-0 text-right font-mono font-semibold tabular-nums text-foreground">
                  {entry.currency}: {formatMoney(entry.amount, entry.currency, locale)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function TodayDispatchCard({
  organizerId,
  todayPickups,
  todayReturns,
  timezone,
}: {
  organizerId: string;
  todayPickups: RentalQueueItem[];
  todayReturns: RentalQueueItem[];
  timezone: string;
}) {
  const locale = useLocale();
  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  });

  const formatTime = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "—" : timeFormatter.format(d);
  };

  const hasAny = todayPickups.length > 0 || todayReturns.length > 0;

  return (
    <section className="rounded-[22px] border border-border bg-card text-card-foreground" aria-labelledby="rental-today-dispatch-title">
      <div className="flex items-center justify-between gap-3 px-4 py-4 sm:px-5">
        <h2 id="rental-today-dispatch-title" className="text-base font-semibold text-foreground">
          Today&apos;s pickups &amp; returns
        </h2>
        <Link
          href={`/dashboard/org/${organizerId}/rentals`}
          className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline"
        >
          All bookings
        </Link>
      </div>

      {!hasAny ? (
        <div className="border-t border-dashed border-border px-4 py-6 sm:px-5 text-center">
          <IconCalendarClock className="mx-auto h-7 w-7 text-muted-foreground/50" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-foreground">No pickups or returns scheduled today</p>
          <p className="mt-1 text-xs text-muted-foreground">Confirmed pickups and active returns due today appear here.</p>
        </div>
      ) : (
        <div className="divide-y divide-border border-t border-border">
          {todayPickups.length > 0 && (
            <div className="p-4 sm:p-5 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Pickups Today ({todayPickups.length})
              </p>
              <ul className="space-y-2">
                {todayPickups.map((b) => (
                  <li key={b.id}>
                    <Link
                      href={`/dashboard/org/${organizerId}/rentals/${b.id}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/60 px-3 py-2.5 transition hover:bg-muted/50"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{b.customerName}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatTime(b.startsAt)}
                          {b.vehicleMake ? ` · ${vehicleLabel(b.vehicleMake, b.vehicleModel)}` : " · Unassigned"}
                        </p>
                      </div>
                      <IconArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {todayReturns.length > 0 && (
            <div className="p-4 sm:p-5 space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Returns Today ({todayReturns.length})
              </p>
              <ul className="space-y-2">
                {todayReturns.map((b) => (
                  <li key={b.id}>
                    <Link
                      href={`/dashboard/org/${organizerId}/rentals/${b.id}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/60 px-3 py-2.5 transition hover:bg-muted/50"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${b.isOverdue ? "bg-red-500" : "bg-emerald-500"}`} aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-foreground">
                            {b.customerName}
                            {b.isOverdue && (
                              <span className="ml-1.5 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-red-700 dark:bg-red-950/60 dark:text-red-300">
                                Overdue
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Due {formatTime(b.endsAt)}
                            {b.vehiclePlate ? ` · ${b.vehiclePlate}` : ""}
                          </p>
                        </div>
                      </div>
                      <IconArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function WebsiteRow({
  organizerId,
  slug,
  published,
  canEdit,
}: {
  organizerId: string;
  slug: string | null;
  published: boolean;
  canEdit: boolean;
}) {
  const locale = useLocale();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const websitePath = slug ? "/" + locale + "/site/" + slug : null;
  const editHref = "/dashboard/org/" + organizerId + "/website/builder";

  async function copyWebsiteLink() {
    if (!websitePath || typeof navigator === "undefined" || !navigator.clipboard) {
      setCopyState("failed");
      return;
    }
    try {
      await navigator.clipboard.writeText(window.location.origin + websitePath);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <div className="border-t border-border py-3 first:border-t-0">
      <div className="flex min-h-10 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <IconGlobe className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">Website</p>
            <p className="truncate text-xs text-muted-foreground">
              {websitePath ? "Live storefront & booking site" : "Not published yet"}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
          {canEdit && (
            <Link
              href={editHref}
              className="inline-flex min-h-10 items-center rounded-lg px-2 text-xs font-semibold text-primary hover:bg-muted"
            >
              Edit
            </Link>
          )}
          {published && websitePath && (
            <>
              <Link
                href={websitePath}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-muted"
              >
                View
                <IconExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={copyWebsiteLink}
                aria-label="Copy website link"
                className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-muted"
              >
                {copyState === "copied" ? <IconCheck className="h-4 w-4" aria-hidden="true" /> : <IconCopy className="h-4 w-4" aria-hidden="true" />}
                <span className="hidden sm:inline">{copyState === "copied" ? "Copied" : "Copy"}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function RentalOverview({
  organizerId,
  timezone,
  periodRangeLabel,
  attentionItems,
  checklistSteps,
  canManage,
  hasReviewsFeature,
  websiteSlug,
  websitePublished,
  revenueMetrics,
  fleetSize,
  availableNow,
  outOnRental,
  maintenanceCount,
  pendingCount,
  pickupsTodayCount,
  returnsTodayCount,
  utilization,
  outstandingBalances,
  outOnRentalSeries,
  days,
  revenue7dByCurrency,
  revenueToday,
  revenueYesterday,
  revenue7d,
  revenueThisMonth,
  methodBreakdown,
  bookingsCreatedInPeriod,
  pickupsInPeriod,
  returnsInPeriod,
  todayPickups,
  todayReturns,
}: RentalOverviewProps) {
  const locale = useLocale();
  const reduceMotion = useReducedMotion();
  const entranceProps = (delay: number) => ({
    initial: reduceMotion ? false as const : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: reduceMotion ? { duration: 0 } : { duration: 0.35, delay },
  });

  const showWebsiteRow = canManage || (websitePublished && Boolean(websiteSlug));

  return (
    <div className="space-y-6">
      {/* 1. Needs attention first */}
      {attentionItems.length > 0 && (
        <motion.div {...entranceProps(0)}>
          <AttentionCard items={attentionItems} organizerId={organizerId} />
        </motion.div>
      )}

      {/* Setup checklist banner if incomplete */}
      <SetupBanner steps={checklistSteps} organizerId={organizerId} />

      {/* 2. Four large tiles: Revenue, Out on rental, Available vehicles, Outstanding balance */}
      <motion.section {...entranceProps(0.04)} aria-label="Rental key metrics">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {/* Tile 1: Revenue (Orange) */}
          <div className="flex min-h-34 flex-col justify-between rounded-[22px] border border-transparent bg-primary p-4 sm:p-5 text-primary-foreground">
            <p className="text-sm font-medium leading-snug text-current/80">Revenue</p>
            <div className="mt-3 space-y-2.5">
              {revenueMetrics.map((entry, idx) => (
                <div key={entry.currency} className="flex items-end justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-xs font-medium text-current/75">{entry.currency}</span>
                      <p className="whitespace-nowrap text-xl sm:text-2xl font-semibold leading-tight tracking-tight tabular-nums">
                        <CountUpMetric value={entry.current} format="money" currency={entry.currency} />
                      </p>
                    </div>
                    <div className="mt-1.5 min-h-5">
                      <DeltaLabel current={entry.current} previous={entry.previous} tone="orange" />
                    </div>
                  </div>
                  {idx === 0 && entry.series && entry.series.length > 0 && (
                    <div className="hidden sm:block shrink-0">
                      <MiniSpark values={entry.series} tone="orange" />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Tile 2: Out on rental */}
          <div className="flex min-h-34 flex-col justify-between rounded-[22px] border border-border bg-card p-4 sm:p-5 text-card-foreground">
            <p className="text-sm font-medium leading-snug text-muted-foreground">Out on rental</p>
            <div className="mt-3 flex items-end justify-between gap-2">
              <div className="min-w-0">
                <p className="text-2xl sm:text-3xl font-semibold leading-none tracking-tight tabular-nums">
                  <CountUpMetric value={outOnRental} format="count" className="tabular-nums" />
                </p>
                <p className="mt-2.5 text-xs text-muted-foreground">
                  {utilization}% utilization ({outOnRental}/{fleetSize})
                </p>
              </div>
              <div className="hidden sm:block shrink-0">
                <MiniBars values={outOnRentalSeries} tone="neutral" />
              </div>
            </div>
          </div>

          {/* Tile 3: Available vehicles */}
          <div className="flex min-h-34 flex-col justify-between rounded-[22px] border border-border bg-card p-4 sm:p-5 text-card-foreground">
            <p className="text-sm font-medium leading-snug text-muted-foreground">Available vehicles</p>
            <div className="mt-3">
              <p className="text-2xl sm:text-3xl font-semibold leading-none tracking-tight tabular-nums">
                <CountUpMetric value={availableNow} format="count" className="tabular-nums" />
              </p>
              <p className="mt-2.5 text-xs text-muted-foreground">
                {fleetSize} total · {maintenanceCount} maintenance
              </p>
            </div>
          </div>

          {/* Tile 4: Outstanding balance (Dark) */}
          <div className="flex min-h-34 flex-col justify-between rounded-[22px] border border-transparent bg-zinc-950 p-4 sm:p-5 text-white dark:bg-zinc-900">
            <p className="text-sm font-medium leading-snug text-current/75">Outstanding balance</p>
            <div className="mt-3 space-y-2">
              {outstandingBalances.map((entry) => (
                <div key={entry.currency} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-xs font-medium text-current/75">{entry.currency}</span>
                  <p className="whitespace-nowrap text-xl sm:text-2xl font-semibold leading-tight tracking-tight tabular-nums">
                    {formatMoney(entry.amount, entry.currency, locale)}
                  </p>
                </div>
              ))}
              <p className="pt-1 text-xs text-current/75">Across active bookings</p>
            </div>
          </div>
        </div>
      </motion.section>

      {/* 3. Revenue chart for last 7 days, beside today's pickups & returns */}
      <motion.div {...entranceProps(0.08)} className="grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        <RevenueSevenDayCard
          days={days}
          revenue7dByCurrency={revenue7dByCurrency}
          revenueToday={revenueToday}
          revenueYesterday={revenueYesterday}
          revenue7d={revenue7d}
          revenueThisMonth={revenueThisMonth}
          revenueThisPeriod={revenueMetrics}
          methodBreakdown={methodBreakdown}
          timezone={timezone}
        />

        <TodayDispatchCard
          organizerId={organizerId}
          todayPickups={todayPickups}
          todayReturns={todayReturns}
          timezone={timezone}
        />
      </motion.div>

      {/* 4. Compact layout for all other rental info & buttons */}
      <motion.div {...entranceProps(0.12)} className="grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        <section className="rounded-[22px] border border-border bg-card p-4 sm:p-5 text-card-foreground space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">Period &amp; fleet activity</h2>
            <span className="text-xs text-muted-foreground">{periodRangeLabel}</span>
          </div>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-background/60 px-3.5 py-2.5">
              <dt className="text-xs text-muted-foreground">Bookings created</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-foreground">{bookingsCreatedInPeriod}</dd>
            </div>
            <div className="rounded-xl border border-border bg-background/60 px-3.5 py-2.5">
              <dt className="text-xs text-muted-foreground">Pickups (period)</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-foreground">{pickupsInPeriod}</dd>
            </div>
            <div className="rounded-xl border border-border bg-background/60 px-3.5 py-2.5">
              <dt className="text-xs text-muted-foreground">Returns (period)</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-foreground">{returnsInPeriod}</dd>
            </div>
            <div className="rounded-xl border border-border bg-background/60 px-3.5 py-2.5">
              <dt className="text-xs text-muted-foreground">Pickups today</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-foreground">{pickupsTodayCount}</dd>
            </div>
            <div className="rounded-xl border border-border bg-background/60 px-3.5 py-2.5">
              <dt className="text-xs text-muted-foreground">Returns today</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-foreground">{returnsTodayCount}</dd>
            </div>
            <div className="rounded-xl border border-border bg-background/60 px-3.5 py-2.5">
              <dt className="text-xs text-muted-foreground">Pending approval</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums text-foreground">{pendingCount}</dd>
            </div>
          </dl>

          {fleetSize > 0 && (
            <div className="flex items-center gap-3 pt-1">
              <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${utilization}%` }} />
              </div>
              <span className="shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">
                {utilization}% utilization ({outOnRental}/{fleetSize})
              </span>
            </div>
          )}
        </section>

        <section className="rounded-[22px] border border-border bg-card px-4 text-card-foreground sm:px-5" aria-labelledby="rental-shortcuts-title">
          <h2 id="rental-shortcuts-title" className="py-4 text-base font-semibold text-foreground">
            Shortcuts
          </h2>
          <Link
            href={`/dashboard/org/${organizerId}/rentals`}
            className="group flex min-h-14 items-center justify-between gap-3 border-t border-border py-3"
          >
            <span className="flex min-w-0 items-center gap-3">
              <IconCalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-foreground">All Bookings</span>
                <span className="block truncate text-xs text-muted-foreground">Manage pickups, returns, and payments</span>
              </span>
            </span>
            <span className="shrink-0 text-sm font-semibold text-primary group-hover:underline">Open</span>
          </Link>
          <Link
            href={`/dashboard/org/${organizerId}/fleet`}
            className="group flex min-h-14 items-center justify-between gap-3 border-t border-border py-3"
          >
            <span className="flex min-w-0 items-center gap-3">
              <IconCar className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-foreground">Fleet</span>
                <span className="block truncate text-xs text-muted-foreground">Vehicles, availability, and rates</span>
              </span>
            </span>
            <span className="shrink-0 text-sm font-semibold text-primary group-hover:underline">Manage</span>
          </Link>
          {canManage && (
            <Link
              href={`/dashboard/org/${organizerId}/fleet/new`}
              className="group flex min-h-14 items-center justify-between gap-3 border-t border-border py-3"
            >
              <span className="flex min-w-0 items-center gap-3">
                <IconPlus className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-foreground">Add Vehicle</span>
                  <span className="block truncate text-xs text-muted-foreground">Register a vehicle in your fleet</span>
                </span>
              </span>
              <span className="shrink-0 text-sm font-semibold text-primary group-hover:underline">Add</span>
            </Link>
          )}
          {canManage && (
            <Link
              href={`/dashboard/org/${organizerId}/rentals/settings`}
              className="group flex min-h-14 items-center justify-between gap-3 border-t border-border py-3"
            >
              <span className="flex min-w-0 items-center gap-3">
                <IconSettings className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-foreground">Rental Settings</span>
                  <span className="block truncate text-xs text-muted-foreground">Deposits, grace periods, and rules</span>
                </span>
              </span>
              <span className="shrink-0 text-sm font-semibold text-primary group-hover:underline">Configure</span>
            </Link>
          )}
          {showWebsiteRow && (
            <WebsiteRow
              organizerId={organizerId}
              slug={websiteSlug}
              published={websitePublished}
              canEdit={canManage}
            />
          )}
          {hasReviewsFeature && (
            <Link
              href={`/dashboard/org/${organizerId}/reviews`}
              className="group flex min-h-14 items-center justify-between gap-3 border-t border-border py-3"
            >
              <span className="flex min-w-0 items-center gap-3">
                <IconStar className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-foreground">Reviews</span>
                  <span className="block truncate text-xs text-muted-foreground">Customer ratings and feedback</span>
                </span>
              </span>
              <span className="shrink-0 text-sm font-semibold text-primary group-hover:underline">Open</span>
            </Link>
          )}
        </section>
      </motion.div>
    </div>
  );
}
