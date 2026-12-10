"use client";

import React from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { IconTicket, IconUserCheck, IconUsers } from "@tabler/icons-react";
import {
  OverviewTile,
  OVERVIEW_TILE_COUNT_CLASS,
  OVERVIEW_TILE_MONEY_CLASS,
  overviewTileMutedClass,
} from "@/components/dashboard/overview/OverviewTile";
import { formatMoney } from "@/lib/money";
import { computeDeltaPercent } from "@/lib/analytics/business/shared";
import type { AnalyticsPeriodDays } from "@/lib/analytics/business/types";
import type { EventAnalyticsData } from "@/lib/analytics/event";

export function EventAnalyticsClient({ data }: { data: EventAnalyticsData }) {
  const t = useTranslations("EntityAnalytics");
  const locale = useLocale();
  const vsLabel = t("vsPrevious");

  const periodOptions: Array<{ days: AnalyticsPeriodDays; label: string }> = [
    { days: 1, label: t("periodToday") },
    { days: 7, label: t("period7d") },
    { days: 30, label: t("period30d") },
    { days: 90, label: t("period90d") },
  ];

  const ticketsDelta = computeDeltaPercent(
    data.ticketsSoldInPeriod,
    data.previousTicketsSold
  );
  const checkinsDelta = computeDeltaPercent(
    data.checkinsInPeriod,
    data.previousCheckins
  );
  const rsvpAcceptedDelta = data.rsvps
    ? computeDeltaPercent(data.rsvps.acceptedInPeriod, data.rsvps.previousAccepted)
    : null;

  const maxDailyCount = Math.max(0, ...data.dailySeries.map((d) => d.count));
  const hasDaily = data.dailySeries.some((d) => d.count > 0);

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-5 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            {t("eventTitle")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{data.eventTitle}</p>
        </div>

        <div className="inline-flex items-center rounded-full border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-1 gap-1">
          {periodOptions.map((opt) => {
            const active = data.periodDays === opt.days;
            return (
              <Link
                key={opt.days}
                href={`?days=${opt.days}`}
                className={`px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors ${
                  active
                    ? "bg-[#ea580c] text-white"
                    : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                }`}
              >
                {opt.label}
              </Link>
            );
          })}
        </div>
      </div>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {data.currentStartDateKey} – {data.currentEndDateKey} · {data.timezone}
      </p>

      {/* Top KPI Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {data.hasTickets ? (
          <>
            <OverviewTile label={t("ticketsRevenue")} tone="orange" index={0}>
              {data.revenueByCurrency.length === 0 ? (
                <p className={`text-sm font-medium ${overviewTileMutedClass("orange")}`}>
                  {t("noPaidSales")}
                </p>
              ) : (
                <div className="space-y-1">
                  {data.revenueByCurrency.map((item) => (
                    <div
                      key={item.currency}
                      className="flex items-baseline justify-between gap-2 flex-wrap"
                    >
                      <span className={OVERVIEW_TILE_MONEY_CLASS}>
                        {formatMoney(item.current, item.currency, locale)}
                      </span>
                      {item.deltaPercent !== null ? (
                        <span className="text-xs font-medium text-white/90 tabular-nums">
                          {item.deltaPercent > 0 ? "+" : ""}
                          {item.deltaPercent}% {vsLabel}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </OverviewTile>

            <OverviewTile label={t("ticketsSold")} tone="neutral" index={1}>
              <div className="space-y-1">
                <p className={OVERVIEW_TILE_COUNT_CLASS}>{data.ticketsSoldInPeriod}</p>
                {ticketsDelta !== null ? (
                  <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 tabular-nums">
                    {ticketsDelta > 0 ? "+" : ""}
                    {ticketsDelta}% {vsLabel}
                  </p>
                ) : null}
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t("allTimeCount", { count: data.totalTicketsSoldAllTime })}
                </p>
              </div>
            </OverviewTile>
          </>
        ) : null}

        {data.rsvps ? (
          <OverviewTile
            label={t("rsvpsAccepted")}
            tone={data.hasTickets ? "neutral" : "orange"}
            index={2}
          >
            <div className="space-y-1">
              <p className={OVERVIEW_TILE_COUNT_CLASS}>{data.rsvps.acceptedTotal}</p>
              {rsvpAcceptedDelta !== null ? (
                <p
                  className={`text-xs font-medium tabular-nums ${
                    data.hasTickets ? "text-zinc-600 dark:text-zinc-400" : "text-white/90"
                  }`}
                >
                  {rsvpAcceptedDelta > 0 ? "+" : ""}
                  {rsvpAcceptedDelta}% {vsLabel}
                </p>
              ) : null}
              <p
                className={`text-xs ${
                  data.hasTickets
                    ? "text-zinc-500 dark:text-zinc-400"
                    : overviewTileMutedClass("orange")
                }`}
              >
                {t("rsvpInvitedWaiting", {
                  invited: data.rsvps.invitedTotal,
                  pending: data.rsvps.pendingTotal,
                })}
              </p>
            </div>
          </OverviewTile>
        ) : null}

        <OverviewTile label={t("checkins")} tone="dark" index={3}>
          <div className="space-y-1">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>{data.checkinsInPeriod}</p>
            {checkinsDelta !== null ? (
              <p className="text-xs font-medium text-zinc-300 tabular-nums">
                {checkinsDelta > 0 ? "+" : ""}
                {checkinsDelta}% {vsLabel}
              </p>
            ) : null}
            <p className={`text-xs ${overviewTileMutedClass("dark")}`}>
              {t("allTimeCount", { count: data.totalCheckinsAllTime })}
            </p>
          </div>
        </OverviewTile>
      </div>

      {/* Daily Trend Chart */}
      <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
        <div className="flex items-center gap-2">
          {data.isInvitation ? (
            <IconUsers className="w-5 h-5 text-[#ea580c]" />
          ) : (
            <IconTicket className="w-5 h-5 text-[#ea580c]" />
          )}
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {data.isInvitation ? t("rsvpRepliesOverTime") : t("ticketSalesOverTime")}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t("dailyLocalContext")}
            </p>
          </div>
        </div>

        {!hasDaily ? (
          <div className="h-36 flex items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">
            {t("noDataYet")}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="h-44 flex items-end gap-1 sm:gap-1.5 pt-4">
              {data.dailySeries.map((pt) => {
                const pct =
                  maxDailyCount > 0
                    ? Math.max(pt.count > 0 ? 6 : 2, Math.round((pt.count / maxDailyCount) * 100))
                    : 2;
                return (
                  <div
                    key={pt.dateKey}
                    title={`${pt.label}: ${pt.count}`}
                    className="flex-1 h-full flex flex-col justify-end items-center group min-w-0"
                  >
                    <div
                      style={{ height: `${pct}%` }}
                      className={`w-full rounded-t-md transition-colors ${
                        pt.count > 0
                          ? "bg-[#ea580c] group-hover:bg-[#c2410c]"
                          : "bg-zinc-100 dark:bg-zinc-800/70"
                      }`}
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
              <span>{data.dailySeries[0]?.label ?? ""}</span>
              {data.dailySeries.length > 2 ? (
                <span>
                  {data.dailySeries[Math.floor(data.dailySeries.length / 2)]?.label ?? ""}
                </span>
              ) : null}
              <span>{data.dailySeries[data.dailySeries.length - 1]?.label ?? ""}</span>
            </div>
          </div>
        )}
      </section>

      {/* Ticket Type Breakdown or RSVP Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {data.hasTickets ? (
          <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
            <div className="flex items-center gap-2">
              <IconTicket className="w-4 h-4 text-[#ea580c]" />
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {t("byTicketType")}
              </h2>
            </div>
            {data.ticketTypeBreakdown.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("noDataYet")}</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {data.ticketTypeBreakdown.map((item) => {
                  const currencies = Object.entries(item.amountsByCurrency ?? {}).sort(([a], [b]) =>
                    a.localeCompare(b)
                  );
                  return (
                    <li
                      key={item.id}
                      className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                    >
                      <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {item.name}
                      </span>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {t("soldUnit", { count: item.count })}
                        </p>
                        {currencies.length > 0 ? (
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                            {currencies
                              .map(([c, amt]) => formatMoney(amt, c, locale))
                              .join(" · ")}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : null}

        {data.rsvps ? (
          <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <IconUserCheck className="w-4 h-4 text-[#ea580c]" />
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {t("rsvpSummary")}
              </h2>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-zinc-600 dark:text-zinc-400">{t("invited")}</span>
                <span className="font-semibold tabular-nums">{data.rsvps.invitedTotal}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600 dark:text-zinc-400">{t("accepted")}</span>
                <span className="font-semibold tabular-nums">{data.rsvps.acceptedTotal}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600 dark:text-zinc-400">{t("declined")}</span>
                <span className="font-semibold tabular-nums">{data.rsvps.declinedTotal}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600 dark:text-zinc-400">{t("pending")}</span>
                <span className="font-semibold tabular-nums">{data.rsvps.pendingTotal}</span>
              </div>
            </div>
          </section>
        ) : null}
      </div>

      {data.hasTickets ? (
        <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-4">
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            {t("eventMoneyRule")}
          </p>
        </section>
      ) : null}
    </div>
  );
}
