"use client";

import { useId } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import {
  IconBriefcase,
  IconCalendarClock,
  IconChevronRight,
  IconGlobe,
  IconSettings,
  IconStar,
  IconUsers,
} from "@tabler/icons-react";
import { formatMoney } from "@/lib/money";
import type { AttentionItem } from "@/lib/overview-types";
import { AttentionCard } from "./AttentionCard";
import { CountUpMetric } from "./CountUpMetric";

export interface ServiceUpcomingAppointment {
  id: string;
  customerName: string;
  serviceTitle: string | null;
  startsAt: string;
  status: string;
}

export interface ServiceBusiestHour {
  hour: number;
  count: number;
}

export interface ServiceSalesCurrency {
  currency: string;
  current: number;
}

export interface ServiceOverviewProps {
  organizerId: string;
  timezone: string;
  attentionItems: AttentionItem[];
  todaysAppointments: number;
  waitingConfirmation: number;
  completedCount: number;
  noShowCount: number;
  days: string[];
  bookingsByDay: number[];
  busiestHours: ServiceBusiestHour[];
  upcomingAppointments: ServiceUpcomingAppointment[];
  canManage: boolean;
  canEditWebsite: boolean;
  websiteSlug: string | null;
  websitePublished: boolean;
  hasReviewsFeature: boolean;
  showSalesSection: boolean;
  salesByCurrency: ServiceSalesCurrency[];
  salesOrderCount: number;
}

function MiniSpark({ values, tone }: { values: number[]; tone: "orange" | "dark" }) {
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
  const strokeColor = tone === "orange" ? "#ffffff" : "#fb923c";
  const dotFill = tone === "orange" ? "var(--primary)" : "#09090b";

  return (
    <svg viewBox="0 0 84 40" className="h-10 w-[84px] shrink-0 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}g`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={strokeColor} stopOpacity={tone === "orange" ? 0.35 : 0.25} />
          <stop offset="1" stopColor={strokeColor} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L80 38 L4 38 Z`} fill={`url(#${id}g)`} />
      <motion.path
        d={line}
        fill="none"
        stroke={strokeColor}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={reduceMotion ? false : { pathLength: 0, opacity: 0.4 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 0.75, ease: "easeOut" }}
      />
      <circle cx={end[0]} cy={end[1]} r="3" fill={dotFill} stroke={strokeColor} strokeWidth="2" />
    </svg>
  );
}

export function ServiceOverview({
  organizerId,
  timezone,
  attentionItems,
  todaysAppointments,
  waitingConfirmation,
  completedCount,
  noShowCount,
  days,
  bookingsByDay,
  busiestHours,
  upcomingAppointments,
  canManage,
  canEditWebsite,
  websiteSlug,
  websitePublished,
  hasReviewsFeature,
  showSalesSection,
  salesByCurrency,
  salesOrderCount,
}: ServiceOverviewProps) {
  const t = useTranslations("Overview.serviceOverview");
  const locale = useLocale();
  const maxDayCount = Math.max(...bookingsByDay, 1);
  const maxHourCount = Math.max(...busiestHours.map((h) => h.count), 1);

  const formatHourLabel = (hour: number) => {
    const d = new Date(Date.UTC(2026, 0, 1, hour, 0, 0));
    return new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      timeZone: "UTC",
    }).format(d);
  };

  return (
    <div className="w-full space-y-5">
      {/* Needs attention */}
      {attentionItems.length > 0 && (
        <AttentionCard items={attentionItems} organizerId={organizerId} />
      )}

      {/* 4 KPI Tiles */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          href={`/dashboard/org/${organizerId}/bookings`}
          className="flex items-end justify-between gap-3 rounded-[22px] bg-primary p-5 text-primary-foreground transition hover:opacity-95"
        >
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary-foreground/80">
              {t("todaysAppointments")}
            </p>
            <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
              <CountUpMetric value={todaysAppointments} format="count" />
            </p>
          </div>
          <MiniSpark values={bookingsByDay} tone="orange" />
        </Link>

        <Link
          href={`/dashboard/org/${organizerId}/bookings`}
          className="flex items-end justify-between gap-3 rounded-[22px] bg-zinc-950 p-5 text-white transition hover:bg-zinc-900 dark:bg-zinc-900 dark:ring-1 dark:ring-border"
        >
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t("waitingConfirmation")}
            </p>
            <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
              <CountUpMetric value={waitingConfirmation} format="count" />
            </p>
          </div>
          <MiniSpark values={bookingsByDay} tone="dark" />
        </Link>

        <Link
          href={`/dashboard/org/${organizerId}/bookings`}
          className="flex flex-col justify-between rounded-[22px] border border-border bg-card p-5 text-card-foreground transition hover:border-primary/40"
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t("completed")}
          </p>
          <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
            <CountUpMetric value={completedCount} format="count" />
          </p>
        </Link>

        <Link
          href={`/dashboard/org/${organizerId}/bookings`}
          className="flex flex-col justify-between rounded-[22px] border border-border bg-card p-5 text-card-foreground transition hover:border-primary/40"
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t("noShows")}
          </p>
          <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
            <CountUpMetric value={noShowCount} format="count" />
          </p>
        </Link>
      </div>

      {/* Bookings by day (7 days) beside Busiest times */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-7">
          <div>
            <h2 className="text-base font-semibold text-foreground">{t("bookingsByDay")}</h2>
            <p className="text-xs text-muted-foreground">{t("last7Days")}</p>
          </div>

          <div className="mt-6 flex h-44 items-end gap-2 sm:gap-3">
            {days.map((day, idx) => {
              const count = bookingsByDay[idx] ?? 0;
              const pct = count > 0 ? Math.max(10, Math.round((count / maxDayCount) * 100)) : 4;
              const shortDay = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(
                new Date(day + "T12:00:00Z")
              );
              return (
                <div key={day} className="flex flex-1 flex-col items-center gap-2">
                  <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
                    {count > 0 ? count : ""}
                  </span>
                  <div className="flex h-32 w-full items-end">
                    <div
                      style={{ height: `${pct}%` }}
                      className={`w-full rounded-t-xl transition-all ${
                        count > 0 ? "bg-primary" : "bg-muted"
                      }`}
                    />
                  </div>
                  <span className="text-[11px] font-medium text-muted-foreground">{shortDay}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-5">
          <div>
            <h2 className="text-base font-semibold text-foreground">{t("busiestTimes")}</h2>
            <p className="text-xs text-muted-foreground">{t("busiestTimesSub")}</p>
          </div>

          {busiestHours.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground">
              {t("noBookingTimesYet")}
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {busiestHours.map((item) => {
                const pct = Math.max(8, Math.round((item.count / maxHourCount) * 100));
                return (
                  <div key={item.hour} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">
                        {formatHourLabel(item.hour)}
                      </span>
                      <span className="font-semibold tabular-nums text-muted-foreground">
                        {t("bookingsCount", { count: item.count })}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Upcoming appointments beside Short links */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="text-base font-semibold text-foreground">{t("upcomingAppointments")}</h2>
            <Link
              href={`/dashboard/org/${organizerId}/bookings`}
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              <span>{t("viewAll")}</span>
              <IconChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {upcomingAppointments.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("noUpcoming")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {upcomingAppointments.map((appt) => (
                <li key={appt.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {appt.customerName}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {appt.serviceTitle ?? "—"}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <span className="text-xs font-semibold tabular-nums text-foreground">
                      {new Intl.DateTimeFormat(locale, {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        timeZone: timezone,
                      }).format(new Date(appt.startsAt))}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        appt.status === "confirmed"
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                      }`}
                    >
                      {appt.status === "confirmed" ? t("statusConfirmed") : t("statusPending")}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-5">
          <h2 className="border-b border-border pb-3 text-base font-semibold text-foreground">
            {t("shortLinks")}
          </h2>
          <div className="mt-2 divide-y divide-border">
            <Link
              href={`/dashboard/org/${organizerId}/bookings`}
              className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
            >
              <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <IconCalendarClock className="h-4 w-4" />
                </span>
                <span>{t("manageBookings")}</span>
              </span>
              <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
            </Link>

            <Link
              href={`/dashboard/org/${organizerId}/services`}
              className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
            >
              <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-foreground">
                  <IconBriefcase className="h-4 w-4" />
                </span>
                <span>{t("manageServices")}</span>
              </span>
              <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
            </Link>

            {canManage && (
              <Link
                href={`/dashboard/org/${organizerId}/workforce`}
                className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
              >
                <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-foreground">
                    <IconUsers className="h-4 w-4" />
                  </span>
                  <span>{t("workforce")}</span>
                </span>
                <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
              </Link>
            )}

            {websiteSlug && websitePublished ? (
              <Link
                href={`/site/${websiteSlug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
              >
                <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-foreground">
                    <IconGlobe className="h-4 w-4" />
                  </span>
                  <span>{t("viewWebsite")}</span>
                </span>
                <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
              </Link>
            ) : canEditWebsite ? (
              <Link
                href={`/dashboard/org/${organizerId}/website`}
                className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
              >
                <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-foreground">
                    <IconGlobe className="h-4 w-4" />
                  </span>
                  <span>{t("editWebsite")}</span>
                </span>
                <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
              </Link>
            ) : null}

            {hasReviewsFeature && (
              <Link
                href={`/dashboard/org/${organizerId}/reviews`}
                className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
              >
                <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-foreground">
                    <IconStar className="h-4 w-4" />
                  </span>
                  <span>{t("reviews")}</span>
                </span>
                <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
              </Link>
            )}

            {canManage && (
              <Link
                href={`/dashboard/org/${organizerId}/settings`}
                className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
              >
                <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-foreground">
                    <IconSettings className="h-4 w-4" />
                  </span>
                  <span>{t("settings")}</span>
                </span>
                <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
              </Link>
            )}
          </div>
        </section>
      </div>

      {/* Sales & orders only if the business sells through Shop or POS */}
      {showSalesSection && (
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="text-base font-semibold text-foreground">{t("salesAndOrders")}</h2>
            <Link
              href={`/dashboard/org/${organizerId}/products`}
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              <span>{t("viewAll")}</span>
              <IconChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("salesRevenue")}
              </p>
              <div className="mt-1 space-y-0.5">
                {salesByCurrency.length === 0 ? (
                  <p className="text-2xl font-bold tabular-nums text-foreground">—</p>
                ) : (
                  salesByCurrency.map((s) => (
                    <p key={s.currency} className="text-2xl font-bold tabular-nums text-foreground">
                      {formatMoney(s.current, s.currency)}
                    </p>
                  ))
                )}
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("salesOrders")}
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
                <CountUpMetric value={salesOrderCount} format="count" />
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
