"use client";

import React from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { IconHeart, IconUsers } from "@tabler/icons-react";
import {
  OverviewTile,
  OVERVIEW_TILE_COUNT_CLASS,
  OVERVIEW_TILE_MONEY_CLASS,
  overviewTileMutedClass,
} from "@/components/dashboard/overview/OverviewTile";
import { formatMoney } from "@/lib/money";
import { computeDeltaPercent } from "@/lib/analytics/business/shared";
import type { AnalyticsPeriodDays } from "@/lib/analytics/business/types";
import type { FundraiserAnalyticsData } from "@/lib/analytics/fundraiser";

export function FundraiserAnalyticsClient({ data }: { data: FundraiserAnalyticsData }) {
  const t = useTranslations("EntityAnalytics");
  const locale = useLocale();
  const vsLabel = t("vsPrevious");

  const periodOptions: Array<{ days: AnalyticsPeriodDays; label: string }> = [
    { days: 1, label: t("periodToday") },
    { days: 7, label: t("period7d") },
    { days: 30, label: t("period30d") },
    { days: 90, label: t("period90d") },
  ];

  const giftsDelta = computeDeltaPercent(data.giftsCount, data.previousGiftsCount);
  const donorsDelta = computeDeltaPercent(
    data.distinctDonorsCount,
    data.previousDistinctDonorsCount
  );

  const maxDailyCount = Math.max(0, ...data.dailySeries.map((d) => d.count));
  const hasDaily = data.dailySeries.some((d) => d.count > 0);

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-5 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            {t("fundraiserTitle")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{data.fundraiserTitle}</p>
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
        <OverviewTile label={t("amountRaised")} tone="orange" index={0}>
          {data.raisedByCurrency.length === 0 ? (
            <p className={`text-sm font-medium ${overviewTileMutedClass("orange")}`}>
              {t("noGiftsInPeriod")}
            </p>
          ) : (
            <div className="space-y-1">
              {data.raisedByCurrency.map((item) => (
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

        <OverviewTile label={t("giftsCount")} tone="neutral" index={1}>
          <div className="space-y-1">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>{data.giftsCount}</p>
            {giftsDelta !== null ? (
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 tabular-nums">
                {giftsDelta > 0 ? "+" : ""}
                {giftsDelta}% {vsLabel}
              </p>
            ) : null}
          </div>
        </OverviewTile>

        <OverviewTile label={t("donorsCount")} tone="neutral" index={2}>
          <div className="space-y-1">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>{data.distinctDonorsCount}</p>
            {donorsDelta !== null ? (
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 tabular-nums">
                {donorsDelta > 0 ? "+" : ""}
                {donorsDelta}% {vsLabel}
              </p>
            ) : null}
            {data.anonymousGiftsCount > 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {t("anonymousGiftsNote", { count: data.anonymousGiftsCount })}
              </p>
            ) : null}
          </div>
        </OverviewTile>

        <OverviewTile label={t("averageGift")} tone="dark" index={3}>
          {data.averageGiftByCurrency.length === 0 ? (
            <p className={`text-sm font-medium ${overviewTileMutedClass("dark")}`}>
              {t("noDataYet")}
            </p>
          ) : (
            <div className="space-y-1">
              {data.averageGiftByCurrency.map((item) => (
                <div
                  key={item.currency}
                  className="flex items-baseline justify-between gap-2 flex-wrap"
                >
                  <span className={OVERVIEW_TILE_MONEY_CLASS}>
                    {formatMoney(Math.round(item.current), item.currency, locale)}
                  </span>
                  {item.deltaPercent !== null ? (
                    <span className="text-xs font-medium text-zinc-300 tabular-nums">
                      {item.deltaPercent > 0 ? "+" : ""}
                      {item.deltaPercent}% {vsLabel}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </OverviewTile>
      </div>

      {/* Daily Gifts Chart + Donors List */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="lg:col-span-2 rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <IconHeart className="w-5 h-5 text-[#ea580c]" />
            <div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {t("giftsOverTime")}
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

        <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <IconUsers className="w-4 h-4 text-[#ea580c]" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {t("topDonors")}
            </h2>
          </div>

          {data.topDonors.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("noDataYet")}</p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {data.topDonors.map((d) => {
                const currencies = Object.entries(d.amountsByCurrency ?? {}).sort(([a], [b]) =>
                  a.localeCompare(b)
                );
                return (
                  <li
                    key={d.id}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                  >
                    <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {d.isAnonymous ? t("anonymousLabel") : d.name}
                    </span>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {currencies
                          .map(([c, amt]) => formatMoney(amt, c, locale))
                          .join(" · ")}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                        {t("giftsUnit", { count: d.count })}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-4">
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          {t("fundraiserMoneyRule")}
        </p>
      </section>
    </div>
  );
}
