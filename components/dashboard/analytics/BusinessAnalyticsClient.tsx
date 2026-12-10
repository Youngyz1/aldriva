"use client";

import React from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  IconAlertTriangle,
  IconCalendarEvent,
  IconCar,
  IconClock,
  IconPackage,
  IconShoppingBag,
  IconStar,
  IconTruck,
} from "@tabler/icons-react";
import {
  OverviewTile,
  OVERVIEW_TILE_COUNT_CLASS,
  OVERVIEW_TILE_MONEY_CLASS,
  overviewTileMutedClass,
} from "@/components/dashboard/overview/OverviewTile";
import { formatMoney } from "@/lib/money";
import {
  type AnalyticsPeriodDays,
  type BusinessAnalyticsData,
  type CurrencyComparison,
  type DailyMetricPoint,
  type HourBucket,
  type RankedMetricItem,
  type WeekdayBucket,
} from "@/lib/analytics/business/types";
import {
  bucketDailySeriesByWeekday,
  computeDeltaPercent as calcDelta,
} from "@/lib/analytics/business/shared";

interface BusinessAnalyticsClientProps {
  data: BusinessAnalyticsData;
  businessQuery: string;
}

function DeltaPill({
  delta,
  currentValue,
  tone = "neutral",
  vsLabel,
}: {
  delta: number | null;
  currentValue?: number;
  tone?: "orange" | "dark" | "neutral";
  vsLabel: string;
}) {
  if (delta === null || currentValue === 0) return null;
  const sign = delta > 0 ? "+" : "";
  const colorClass =
    tone === "orange"
      ? "text-white/90"
      : tone === "dark"
        ? "text-zinc-300"
        : delta >= 0
          ? "text-emerald-700 dark:text-emerald-400"
          : "text-rose-700 dark:text-rose-400";

  return (
    <span className={`text-xs font-medium tabular-nums ${colorClass}`}>
      {sign}
      {delta}% {vsLabel}
    </span>
  );
}

function CurrencyStack({
  items,
  locale,
  tone = "neutral",
  emptyLabel,
  vsLabel,
}: {
  items: CurrencyComparison[];
  locale: string;
  tone?: "orange" | "dark" | "neutral";
  emptyLabel: string;
  vsLabel: string;
}) {
  if (items.length === 0) {
    return (
      <p className={`text-sm font-medium ${overviewTileMutedClass(tone)}`}>
        {emptyLabel}
      </p>
    );
  }

  return (
    <div className="space-y-1">
      {items.map((item) => (
        <div key={item.currency} className="flex items-baseline justify-between gap-2 flex-wrap">
          <span className={OVERVIEW_TILE_MONEY_CLASS}>
            {formatMoney(item.current, item.currency, locale)}
          </span>
          <DeltaPill
            delta={item.deltaPercent}
            currentValue={item.current}
            tone={tone}
            vsLabel={vsLabel}
          />
        </div>
      ))}
    </div>
  );
}

function DailyBarChart({
  title,
  subtitle,
  points,
  mode,
  locale,
  emptyLabel,
}: {
  title: string;
  subtitle?: string;
  points: DailyMetricPoint[];
  mode: "count" | "money";
  locale: string;
  emptyLabel: string;
}) {
  // For money mode, pick primary currency if single or show count fallback per bar tooltip
  const currencies = Array.from(
    new Set(points.flatMap((p) => Object.keys(p.amountsByCurrency)))
  ).sort();
  const primaryCurrency = currencies[0] ?? null;

  const values = points.map((p) =>
    mode === "money" && primaryCurrency
      ? Math.max(0, p.amountsByCurrency[primaryCurrency] ?? 0)
      : p.count
  );
  const maxVal = Math.max(0, ...values);
  const hasAny = values.some((v) => v > 0);

  return (
    <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            {title}
          </h2>
          {subtitle ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              {subtitle}
              {mode === "money" && currencies.length > 1 && primaryCurrency
                ? ` (${primaryCurrency})`
                : ""}
            </p>
          ) : null}
        </div>
      </div>

      {!hasAny ? (
        <div className="h-40 flex items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">
          {emptyLabel}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="h-44 flex items-end gap-1 sm:gap-1.5 pt-4">
            {points.map((point, idx) => {
              const val = values[idx] ?? 0;
              const pct = maxVal > 0 ? Math.max(val > 0 ? 6 : 2, Math.round((val / maxVal) * 100)) : 2;
              const tooltipAmount =
                primaryCurrency && point.amountsByCurrency[primaryCurrency]
                  ? formatMoney(point.amountsByCurrency[primaryCurrency], primaryCurrency, locale)
                  : null;
              const titleText = tooltipAmount
                ? `${point.label}: ${tooltipAmount} (${point.count})`
                : `${point.label}: ${point.count}`;

              return (
                <div
                  key={point.dateKey}
                  title={titleText}
                  className="flex-1 h-full flex flex-col justify-end items-center group min-w-0"
                >
                  <div
                    style={{ height: `${pct}%` }}
                    className={`w-full rounded-t-md transition-colors ${
                      val > 0
                        ? "bg-[#ea580c] group-hover:bg-[#c2410c]"
                        : "bg-zinc-100 dark:bg-zinc-800/70"
                    }`}
                  />
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
            <span>{points[0]?.label ?? ""}</span>
            {points.length > 2 ? (
              <span>{points[Math.floor(points.length / 2)]?.label ?? ""}</span>
            ) : null}
            <span>{points[points.length - 1]?.label ?? ""}</span>
          </div>
        </div>
      )}
    </section>
  );
}

function RankedListCard({
  title,
  icon,
  items,
  countLabel,
  locale,
  emptyLabel,
}: {
  title: string;
  icon?: React.ReactNode;
  items: RankedMetricItem[];
  countLabel: (count: number) => string;
  locale: string;
  emptyLabel: string;
}) {
  return (
    <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
      <div className="flex items-center gap-2">
        {icon}
        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
          {title}
        </h2>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">{emptyLabel}</p>
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
          {items.map((item) => {
            const currencyEntries = Object.entries(item.amountsByCurrency ?? {}).sort(([a], [b]) =>
              a.localeCompare(b)
            );
            return (
              <li
                key={item.id}
                className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {item.name}
                  </p>
                  {item.subtitle ? (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                      {item.subtitle}
                    </p>
                  ) : null}
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {countLabel(item.count)}
                  </p>
                  {currencyEntries.length > 0 ? (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                      {currencyEntries
                        .map(([cur, amt]) => formatMoney(amt, cur, locale))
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
  );
}

function BucketDistributionCard({
  title,
  items,
  emptyLabel,
  unitLabel,
}: {
  title: string;
  items: Array<HourBucket | WeekdayBucket>;
  emptyLabel: string;
  unitLabel: string;
}) {
  const top = items.slice(0, 6);
  const max = top[0]?.count ?? 0;

  return (
    <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
      <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
        {title}
      </h2>
      {top.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">{emptyLabel}</p>
      ) : (
        <div className="space-y-2.5">
          {top.map((item) => {
            const pct = max > 0 ? Math.max(8, Math.round((item.count / max) * 100)) : 0;
            return (
              <div key={item.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-800 dark:text-zinc-200">
                    {item.label}
                  </span>
                  <span className="tabular-nums text-zinc-600 dark:text-zinc-400">
                    {item.count} {unitLabel}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#ea580c]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function BusinessAnalyticsClient({
  data,
  businessQuery,
}: BusinessAnalyticsClientProps) {
  const t = useTranslations("BusinessAnalytics");
  const locale = useLocale();
  const vsLabel = t("vsPrevious");

  const periodOptions: Array<{ days: AnalyticsPeriodDays; label: string }> = [
    { days: 1, label: t("periodToday") },
    { days: 7, label: t("period7d") },
    { days: 30, label: t("period30d") },
    { days: 90, label: t("period90d") },
  ];
  const groupByWeekday = data.periodDays === 30 || data.periodDays === 90;

  const hasAnySection = Boolean(
    data.orders || data.reservations || data.commerce || data.rentals || data.reviews
  );

  // Build up to 4 priority top summary tiles across active modules
  const topTiles: Array<{
    key: string;
    label: string;
    tone: "orange" | "dark" | "neutral";
    content: React.ReactNode;
  }> = [];

  if (data.orders) {
    topTiles.push({
      key: "orders-sales",
      label: t("tiles.orderSales"),
      tone: "orange",
      content: (
        <div className="space-y-1">
          <CurrencyStack
            items={data.orders.salesByCurrency}
            locale={locale}
            tone="orange"
            emptyLabel={t("noPaidSales")}
            vsLabel={vsLabel}
          />
          <p className={`text-xs ${overviewTileMutedClass("orange")}`}>
            {t("ordersPaidCount", { count: data.orders.paidOrdersCount })}
          </p>
        </div>
      ),
    });
  } else if (data.rentals) {
    topTiles.push({
      key: "rentals-earned",
      label: t("tiles.rentalEarned"),
      tone: "orange",
      content: (
        <div className="space-y-1">
          <CurrencyStack
            items={data.rentals.earnedByCurrency}
            locale={locale}
            tone="orange"
            emptyLabel={t("noPaidSales")}
            vsLabel={vsLabel}
          />
          <p className={`text-xs ${overviewTileMutedClass("orange")}`}>
            {t("rentalBookingsCount", { count: data.rentals.bookingsCount })}
          </p>
        </div>
      ),
    });
  } else if (data.reservations) {
    const delta = calcDelta(
      data.reservations.totalBookings,
      data.reservations.previousTotalBookings
    );
    topTiles.push({
      key: "reservations-total",
      label: t("tiles.bookings"),
      tone: "orange",
      content: (
        <div className="space-y-1">
          <p className={OVERVIEW_TILE_COUNT_CLASS}>
            {data.reservations.totalBookings}
          </p>
          <DeltaPill delta={delta} tone="orange" vsLabel={vsLabel} currentValue={data.reservations.totalBookings} />
        </div>
      ),
    });
  } else if (data.commerce?.posSalesByCurrency.length) {
    topTiles.push({
      key: "pos-sales",
      label: t("tiles.posSales"),
      tone: "orange",
      content: (
        <CurrencyStack
          items={data.commerce.posSalesByCurrency}
          locale={locale}
          tone="orange"
          emptyLabel={t("noPaidSales")}
          vsLabel={vsLabel}
        />
      ),
    });
  } else if (data.commerce?.hasShop) {
    topTiles.push({
      key: "shop-sales",
      label: t("tiles.shopSales"),
      tone: "orange",
      content: (
        <CurrencyStack
          items={data.commerce.shopSalesByCurrency}
          locale={locale}
          tone="orange"
          emptyLabel={t("noPaidSales")}
          vsLabel={vsLabel}
        />
      ),
    });
  }

  if (data.orders && topTiles.length < 4) {
    topTiles.push({
      key: "orders-avg",
      label: t("tiles.averageOrder"),
      tone: "neutral",
      content:
        data.orders.paidOrdersCount === 0 ||
        data.orders.averageOrderByCurrency.length === 0 ? (
          <p className={OVERVIEW_TILE_COUNT_CLASS}>—</p>
        ) : (
          <CurrencyStack
            items={data.orders.averageOrderByCurrency}
            locale={locale}
            emptyLabel="—"
            vsLabel={vsLabel}
          />
        ),
    });
  }

  if (data.reservations && topTiles.every((x) => x.key !== "reservations-total") && topTiles.length < 4) {
    const delta = calcDelta(
      data.reservations.totalBookings,
      data.reservations.previousTotalBookings
    );
    topTiles.push({
      key: "reservations-total-2",
      label: t("tiles.bookings"),
      tone: "neutral",
      content: (
        <div className="space-y-1">
          <p className={OVERVIEW_TILE_COUNT_CLASS}>
            {data.reservations.totalBookings}
          </p>
          <DeltaPill delta={delta} vsLabel={vsLabel} currentValue={data.reservations.totalBookings} />
        </div>
      ),
    });
  }

  if (data.rentals && topTiles.length < 4) {
    topTiles.push({
      key: "rentals-unpaid",
      label: t("tiles.unpaidBalances"),
      tone: "neutral",
      content:
        data.rentals.unpaidByCurrency.length === 0 ? (
          <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
            {t("noneUnpaid")}
          </p>
        ) : (
          <div className="space-y-1">
            {data.rentals.unpaidByCurrency.map((u) => (
              <div key={u.currency} className="flex items-baseline justify-between gap-2">
                <span className={OVERVIEW_TILE_MONEY_CLASS}>
                  {formatMoney(u.amount, u.currency, locale)}
                </span>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t("bookingsShort", { count: u.bookingCount })}
                </span>
              </div>
            ))}
          </div>
        ),
    });
  }

  if (data.commerce?.hasShop && topTiles.every((x) => x.key !== "shop-sales") && topTiles.length < 4) {
    topTiles.push({
      key: "shop-sales-2",
      label: t("tiles.shopSales"),
      tone: "neutral",
      content: (
        <CurrencyStack
          items={data.commerce.shopSalesByCurrency}
          locale={locale}
          emptyLabel={t("noPaidSales")}
          vsLabel={vsLabel}
        />
      ),
    });
  }

  if (data.commerce?.hasPos && topTiles.every((x) => x.key !== "pos-sales") && topTiles.length < 4) {
    topTiles.push({
      key: "pos-sales-2",
      label: t("tiles.posSales"),
      tone: "neutral",
      content: (
        <CurrencyStack
          items={data.commerce.posSalesByCurrency}
          locale={locale}
          emptyLabel={t("noPaidSales")}
          vsLabel={vsLabel}
        />
      ),
    });
  }

  if (data.reviews && topTiles.length < 4) {
    topTiles.push({
      key: "reviews-rating",
      label: t("tiles.averageRating"),
      tone: "dark",
      content: (
        <div className="space-y-1">
          <p className={OVERVIEW_TILE_COUNT_CLASS}>
            {data.reviews.averageRating !== null
              ? `${data.reviews.averageRating.toFixed(1)} / 5`
              : "—"}
          </p>
          <p className={`text-xs ${overviewTileMutedClass("dark")}`}>
            {t("newReviewsCount", { count: data.reviews.newReviewsCount })}
          </p>
        </div>
      ),
    });
  }

  // Ensure the last tile uses dark contrast if there are 4 tiles
  if (topTiles.length === 4 && topTiles[3].tone === "neutral") {
    topTiles[3].tone = "dark";
  }

  const topTilesGridClass =
    topTiles.length === 1
      ? "grid grid-cols-1 gap-4"
      : topTiles.length === 3
        ? "grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4"
        : "grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4";
  const commerceVisibleCount = data.commerce
    ? (data.commerce.hasShop ? 1 : 0) +
      (data.commerce.posCompletedCount > 0 || data.commerce.posBestItems.length > 0 ? 1 : 0) +
      (data.commerce.hasInventory ? 1 : 0)
    : 0;
  const commerceGridClass =
    commerceVisibleCount <= 1
      ? "grid grid-cols-1 gap-4"
      : commerceVisibleCount === 2
        ? "grid grid-cols-1 md:grid-cols-2 gap-4"
        : "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4";

  return (
    <div className="space-y-6">
      {/* Period Selector & Timezone Context */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-full border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-1 gap-1">
          {periodOptions.map((opt) => {
            const active = data.periodDays === opt.days;
            return (
              <Link
                key={opt.days}
                href={`?tab=performance&days=${opt.days}${businessQuery}`}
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
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {data.currentStartDateKey} – {data.currentEndDateKey} · {data.timezone}
        </p>
      </div>

      {!hasAnySection ? (
        <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-8 text-center">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {t("noActiveModules")}
          </p>
        </section>
      ) : (
        <>
          {/* Top KPI Tiles */}
          {topTiles.length > 0 ? (
            <div className={topTilesGridClass}>
              {topTiles.map((tile, idx) => (
                <OverviewTile
                  key={tile.key}
                  label={tile.label}
                  tone={tile.tone}
                  index={idx}
                  className={
                    topTiles.length === 3 && idx === 2 ? "sm:col-span-2 xl:col-span-1" : undefined
                  }
                >
                  {tile.content}
                </OverviewTile>
              ))}
            </div>
          ) : null}

          {/* Food Orders + Kitchen + Delivery */}
          {data.orders ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <IconShoppingBag className="w-5 h-5 text-[#ea580c]" />
                <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("sections.orders")}
                </h2>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2">
                  <DailyBarChart
                    title={groupByWeekday ? t("ordersByWeekdayTitle") : t("ordersChartTitle")}
                    subtitle={groupByWeekday ? t("byWeekdaySubtitle") : t("ordersChartSubtitle")}
                    points={
                      groupByWeekday
                        ? bucketDailySeriesByWeekday(data.orders.dailySeries, locale)
                        : data.orders.dailySeries
                    }
                    mode="money"
                    locale={locale}
                    emptyLabel={t("noDataYet")}
                  />
                </div>
                <BucketDistributionCard
                  title={t("busiestHours")}
                  items={data.orders.busiestHours}
                  emptyLabel={t("noDataYet")}
                  unitLabel={t("ordersUnit")}
                />
              </div>

              <div
                className={`grid grid-cols-1 gap-4 ${
                  data.orders.delivery ? "md:grid-cols-3" : "md:grid-cols-2"
                }`}
              >
                <RankedListCard
                  title={t("bestDishes")}
                  items={data.orders.bestDishes}
                  countLabel={(c) => t("soldUnit", { count: c })}
                  locale={locale}
                  emptyLabel={t("noDataYet")}
                />

                <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <IconClock className="w-4 h-4 text-zinc-500" />
                    <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      {t("kitchenAndCancellations")}
                    </h3>
                  </div>
                  <div className="space-y-3 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-600 dark:text-zinc-400">
                        {t("cancellations")}
                      </span>
                      <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {data.orders.cancellationsCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-zinc-600 dark:text-zinc-400">
                        {t("prepTime")}
                      </span>
                      <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 text-right">
                        {data.orders.prepTimeMinutes !== null
                          ? t("prepMinutesValue", {
                              minutes: data.orders.prepTimeMinutes,
                              samples: data.orders.prepTimeSampleCount,
                            })
                          : t("notTrackedYet")}
                      </span>
                    </div>
                  </div>
                </section>

                {data.orders.delivery ? (
                  <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <IconTruck className="w-4 h-4 text-zinc-500" />
                      <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                        {t("deliverySection")}
                      </h3>
                    </div>
                    <div className="space-y-3 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-zinc-600 dark:text-zinc-400">
                          {t("deliveriesCompleted")}
                        </span>
                        <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {data.orders.delivery.completedCount}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-zinc-600 dark:text-zinc-400">
                          {t("deliveriesFailed")}
                        </span>
                        <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {data.orders.delivery.failedCount}
                        </span>
                      </div>
                    </div>
                  </section>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Reservations & Appointments */}
          {data.reservations ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <IconCalendarEvent className="w-5 h-5 text-[#ea580c]" />
                <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("sections.reservations")}
                </h2>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2">
                  <DailyBarChart
                    title={t("bookingsChartTitle")}
                    subtitle={t("bookingsChartSubtitle")}
                    points={data.reservations.dailySeries}
                    mode="count"
                    locale={locale}
                    emptyLabel={t("noDataYet")}
                  />
                </div>
                <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3">
                  <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    {t("bookingOutcomes")}
                  </h3>
                  <div className="space-y-2.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-600 dark:text-zinc-400">
                        {t("completed")}
                      </span>
                      <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {data.reservations.completedBookings}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-600 dark:text-zinc-400">
                        {t("noShows")}
                      </span>
                      <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {data.reservations.noShowsCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-600 dark:text-zinc-400">
                        {t("cancellations")}
                      </span>
                      <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {data.reservations.cancellationsCount}
                      </span>
                    </div>
                  </div>
                </section>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <BucketDistributionCard
                  title={t("busiestDays")}
                  items={data.reservations.busiestDays}
                  emptyLabel={t("noDataYet")}
                  unitLabel={t("bookingsUnit")}
                />
                <BucketDistributionCard
                  title={t("busiestHours")}
                  items={data.reservations.busiestHours}
                  emptyLabel={t("noDataYet")}
                  unitLabel={t("bookingsUnit")}
                />
              </div>
            </div>
          ) : null}

          {/* Shop, POS & Inventory */}
          {data.commerce ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <IconPackage className="w-5 h-5 text-[#ea580c]" />
                <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("sections.commerce")}
                </h2>
              </div>

              {!data.commerce.posRefundsTableAvailable &&
              data.commerce.posPartiallyRefundedCount > 0 ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {t("posPartialRefundNote", {
                    count: data.commerce.posPartiallyRefundedCount,
                  })}
                </p>
              ) : null}

              <div className={commerceGridClass}>
                {commerceVisibleCount === 0 ? (
                  <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("noDataYet")}</p>
                ) : null}
                {data.commerce.hasShop ? (
                  <RankedListCard
                    title={t("bestProducts")}
                    items={data.commerce.shopBestProducts}
                    countLabel={(c) => t("soldUnit", { count: c })}
                    locale={locale}
                    emptyLabel={t("noDataYet")}
                  />
                ) : null}

                {data.commerce.posCompletedCount > 0 ||
                data.commerce.posBestItems.length > 0 ? (
                  <RankedListCard
                    title={t("bestPosItems")}
                    items={data.commerce.posBestItems}
                    countLabel={(c) => t("soldUnit", { count: c })}
                    locale={locale}
                    emptyLabel={t("noDataYet")}
                  />
                ) : null}

                {data.commerce.hasInventory ? (
                  <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <IconAlertTriangle className="w-4 h-4 text-[#ea580c]" />
                        <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                          {t("lowStock")}
                        </h3>
                      </div>
                      <span className="text-xs text-zinc-500 dark:text-zinc-400">
                        {t("trackedItems", {
                          count: data.commerce.inventoryTrackedCount,
                        })}
                      </span>
                    </div>
                    {data.commerce.lowStockItems.length === 0 ? (
                      <p className="text-sm text-zinc-500 dark:text-zinc-400">
                        {t("noLowStock")}
                      </p>
                    ) : (
                      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                        {data.commerce.lowStockItems.map((item) => (
                          <li
                            key={item.id}
                            className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                                {item.name}
                              </p>
                              {item.sku ? (
                                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                  {item.sku}
                                </p>
                              ) : null}
                            </div>
                            <span className="text-xs font-semibold tabular-nums text-rose-700 dark:text-rose-400 shrink-0">
                              {item.onHand} / {item.minStock} {item.unit}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Rentals */}
          {data.rentals ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <IconCar className="w-5 h-5 text-[#ea580c]" />
                <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("sections.rentals")}
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t("rentalRevenue")}
                  </p>
                  <div className="mt-1">
                    <CurrencyStack
                      items={data.rentals.earnedByCurrency}
                      locale={locale}
                      emptyLabel="—"
                      vsLabel={vsLabel}
                    />
                  </div>
                </section>
                <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t("rentalBookingsInPeriod")}
                  </p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {data.rentals.bookingsCount}
                  </p>
                </section>
                <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t("rentalPickups")}
                  </p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {data.rentals.pickupsCount}
                  </p>
                </section>
                <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t("rentalReturns")}
                  </p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {data.rentals.returnsCount}
                  </p>
                </section>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2">
                  <DailyBarChart
                    title={t("rentalsChartTitle")}
                    subtitle={t("rentalsChartSubtitle")}
                    points={
                      groupByWeekday
                        ? bucketDailySeriesByWeekday(data.rentals.dailySeries, locale)
                        : data.rentals.dailySeries
                    }
                    mode="money"
                    locale={locale}
                    emptyLabel={t("noDataYet")}
                  />
                </div>
                <RankedListCard
                  title={t("vehicleUsage")}
                  items={data.rentals.vehicleUsage}
                  countLabel={(c) => t("bookingsShort", { count: c })}
                  locale={locale}
                  emptyLabel={t("noDataYet")}
                />
              </div>
            </div>
          ) : null}

          {/* Reviews */}
          {data.reviews ? (
            <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <IconStar className="w-5 h-5 text-[#ea580c]" />
                <div>
                  <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    {t("sections.reviews")}
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t("reviewsSummary", {
                      total: data.reviews.totalApprovedCount,
                      newCount: data.reviews.newReviewsCount,
                    })}
                  </p>
                </div>
              </div>
              <div className="text-2xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                {data.reviews.averageRating !== null
                  ? `${data.reviews.averageRating.toFixed(1)} / 5`
                  : "—"}
              </div>
            </section>
          ) : null}

          {/* Money Calculation Transparency Note */}
          {data.moneyCalculations.length > 0 ? (
            <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-4 space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-300">
                {t("moneyRulesTitle")}
              </h3>
              <ul className="text-xs text-zinc-600 dark:text-zinc-400 space-y-1 list-disc pl-4">
                {data.moneyCalculations.map((key) => (
                  <li key={key}>{t(`moneyRules.${key}`)}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
