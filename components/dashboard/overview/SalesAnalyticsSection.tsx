"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import { IconChartBar, IconClock } from "@tabler/icons-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";

export interface SalesSeries {
  currency: string;
  values: number[];
}

interface SalesAnalyticsSectionProps {
  businessName: string;
  days: string[];
  salesByCurrency: SalesSeries[];
  ordersByHour: number[][];
  orderCount: number;
  timezone: string;
  foodOverview?: boolean;
  bucketByWeekday?: boolean;
  periodKind?: string;
}

function utcDate(dateKey: string) {
  return new Date(`${dateKey}T12:00:00.000Z`);
}

function hourLabel(hour: number) {
  return String(hour).padStart(2, "0");
}

export function SalesAnalyticsSection({
  businessName,
  days,
  salesByCurrency,
  ordersByHour,
  orderCount,
  timezone,
  foodOverview = false,
  bucketByWeekday = false,
  periodKind,
}: SalesAnalyticsSectionProps) {
  const t = useTranslations("Overview.salesAnalytics");
  const locale = useLocale();
  const reduceMotion = useReducedMotion();
  const [selectedDay, setSelectedDay] = useState(Math.max(days.length - 1, 0));
  const transition = reduceMotion
    ? { duration: 0 }
    : { duration: 0.45, ease: [0.22, 1, 0.36, 1] as const };
  const periodSubtitle = bucketByWeekday
    ? t("byWeekdaySubtitle")
    : periodKind === "today"
      ? t("todaySubtitle")
      : periodKind === "custom"
        ? t("rangeSubtitle")
        : t("lastSevenDays");
  const periodCountLabel = bucketByWeekday
    ? t("weekdayCount", { count: orderCount })
    : periodKind === "today"
      ? t("todayCount", { count: orderCount })
      : periodKind === "custom"
        ? t("rangeCount", { count: orderCount })
        : t("lastSevenDaysCount", { count: orderCount });
  const foodTitle = bucketByWeekday
    ? t("foodWeekdayTitle")
    : periodKind === "today"
      ? t("foodTodayTitle")
      : t("foodSevenDayTitle");

  const weekdayFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }),
    [locale]
  );
  const dayNumberFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: "numeric", timeZone: "UTC" }),
    [locale]
  );

  const heatRows = foodOverview
    ? [
        { key: "00-12", label: t("bucket00To12"), counts: days.map((_, day) => ordersByHour.slice(0, 12).reduce((sum, row) => sum + (row[day] ?? 0), 0)) },
        { key: "12-15", label: t("bucket12To15"), counts: days.map((_, day) => ordersByHour.slice(12, 15).reduce((sum, row) => sum + (row[day] ?? 0), 0)) },
        { key: "15-18", label: t("bucket15To18"), counts: days.map((_, day) => ordersByHour.slice(15, 18).reduce((sum, row) => sum + (row[day] ?? 0), 0)) },
        { key: "18-24", label: t("bucket18To24"), counts: days.map((_, day) => ordersByHour.slice(18, 24).reduce((sum, row) => sum + (row[day] ?? 0), 0)) },
      ]
    : Array.from({ length: 24 }, (_, hour) => ({
        key: String(hour),
        label: hour % 3 === 0 ? hourLabel(hour) : "",
        counts: days.map((_, day) => ordersByHour[hour]?.[day] ?? 0),
      }));
  const heatmapCells = heatRows.flatMap((row, rowIndex) =>
    row.counts.map((count, day) => ({ row: rowIndex, day, count }))
  );
  const heatmapMax = heatmapCells.reduce((maximum, cell) => Math.max(maximum, cell.count), 0);
  const busiestCell = heatmapCells.reduce(
    (busiest, cell) => (cell.count > busiest.count ? cell : busiest),
    { row: 0, day: 0, count: 0 }
  );
  const heatLevel = (count: number) =>
    count === 0 || heatmapMax === 0 ? 0 : Math.min(4, Math.ceil((count / heatmapMax) * 4));
  const heatClasses = [
    "bg-muted",
    "bg-brand-50 dark:bg-brand-950",
    "bg-brand-100 dark:bg-brand-900",
    "bg-brand-300 dark:bg-brand-800",
    "bg-brand-700 dark:bg-brand-500",
  ];
  const summaryDate = days[busiestCell.day] ? utcDate(days[busiestCell.day]) : new Date(0);
  const summaryDay = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(summaryDate);
  const summaryPeriod = heatRows[busiestCell.row]?.label ?? "";
  const chartSeries = salesByCurrency.length === 0 && foodOverview
    ? [{ currency: "", values: days.map(() => 0) }]
    : salesByCurrency;

  return (
    <section className="space-y-4" aria-labelledby={foodOverview ? "sales-by-day-title" : "sales-analytics-title"}>
      {!foodOverview && <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border pb-3">
        <div>
          <h2 id="sales-analytics-title" className="text-lg font-semibold text-foreground">
            {t("title")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{businessName}</p>
        </div>
        <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <IconClock className="h-4 w-4" aria-hidden="true" />
          {t("timezone", { timezone })}
        </p>
      </div>}

      <div className={foodOverview ? "grid gap-4 lg:grid-cols-[3fr_2fr]" : "grid gap-4 xl:grid-cols-2"}>
        <Card className="rounded-[22px] shadow-none" aria-labelledby="sales-by-day-title">
          <CardHeader className="px-4 pb-2 pt-4 sm:px-5 sm:pt-5">
            <div className="flex items-center gap-2">
              <IconChartBar className="h-4 w-4 text-primary" aria-hidden="true" />
              <CardTitle id="sales-by-day-title" className="text-base">
                {foodOverview ? foodTitle : t("salesByDay")}
              </CardTitle>
            </div>
            <p className="text-sm text-muted-foreground">{periodSubtitle}</p>
          </CardHeader>
          <CardContent className="space-y-5 px-4 pb-4 sm:px-5 sm:pb-5">
            {salesByCurrency.length === 0 && !foodOverview ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{t("noOrders")}</p>
            ) : (
              chartSeries.map((series) => {
                const max = Math.max(...series.values, 0);
                const currentValue = series.values[selectedDay] ?? 0;
                const activeLabel = days[selectedDay] ?? "";

                return (
                  <div key={series.currency} className="space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-medium text-muted-foreground">
                        {series.currency ? t("currencySales", { currency: series.currency }) : "—"}
                      </p>
                      <p className="text-sm font-semibold tabular-nums text-foreground">
                        {series.currency && activeLabel ? (
                          <>
                            <span className="sr-only">{activeLabel}: </span>
                            {formatMoney(currentValue, series.currency, locale)}
                          </>
                        ) : series.currency ? formatMoney(currentValue, series.currency, locale) : "—"}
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
                      <div
                        className="relative grid gap-1"
                        style={{ gridTemplateColumns: `repeat(${Math.max(days.length, 1)}, minmax(0, 1fr))` }}
                      >
                        {days.map((date, index) => {
                          const amount = series.values[index] ?? 0;
                          const height = max > 0 ? (amount / max) * 100 : (foodOverview ? 1 : 0);
                          const dateValue = utcDate(date);
                          return (
                            <button
                              key={date}
                              type="button"
                              aria-pressed={selectedDay === index}
                              aria-label={series.currency
                                ? t("daySales", {
                                    date: new Intl.DateTimeFormat(locale, {
                                      dateStyle: "full",
                                      timeZone: "UTC",
                                    }).format(dateValue),
                                    amount: formatMoney(amount, series.currency, locale),
                                  })
                                : t("dayNoSales", {
                                    date: new Intl.DateTimeFormat(locale, {
                                      dateStyle: "full",
                                      timeZone: "UTC",
                                    }).format(dateValue),
                                  })}
                              onPointerEnter={() => setSelectedDay(index)}
                              onFocus={() => setSelectedDay(index)}
                              onClick={() => setSelectedDay(index)}
                              className="flex min-w-0 flex-col items-center gap-1 rounded-md px-0.5 pb-1 pt-2 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                            >
                              <span className="flex h-28 w-full items-end justify-center px-1">
                                <motion.span
                                  className={`w-full max-w-8 rounded-t-md ${
                                    selectedDay === index ? "bg-primary" : "bg-brand-400 dark:bg-brand-600"
                                  }`}
                                  initial={reduceMotion ? false : { height: 0 }}
                                  animate={{ height: `${height}%` }}
                                  transition={reduceMotion ? { duration: 0 } : { duration: 0.65, delay: index * 0.035 }}
                                  aria-hidden="true"
                                />
                              </span>
                              <span className="text-[11px] font-medium leading-4">
                                {weekdayFormatter.format(dateValue)}
                              </span>
                              <span className="text-[11px] leading-4 text-muted-foreground/80">
                                {dayNumberFormatter.format(dateValue)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <p className="text-xs text-muted-foreground">
              {t("grossSalesNote")}
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-[22px] shadow-none" aria-labelledby="orders-by-hour-title">
          <CardHeader className="px-4 pb-2 pt-4 sm:px-5 sm:pt-5">
            <div className="flex items-center gap-2">
              <IconClock className="h-4 w-4 text-primary" aria-hidden="true" />
              <CardTitle id="orders-by-hour-title" className="text-base">
                {foodOverview ? t("ordersByTimeBlocks") : t("ordersByHour")}
              </CardTitle>
            </div>
            <p className="text-sm text-muted-foreground">
              {periodCountLabel}
            </p>
          </CardHeader>
          <CardContent className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5">
            <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground" aria-hidden="true">
              <span>{t("fewer")}</span>
              {heatClasses.map((className, index) => (
                <span key={className} className={`h-3 w-3 rounded-sm ${className}`} data-level={index} />
              ))}
              <span>{t("more")}</span>
            </div>

            <div
              className="grid gap-x-1 gap-y-1"
              style={{
                gridTemplateColumns: `${foodOverview ? 48 : 36}px repeat(${Math.max(days.length, 1)}, minmax(0, 1fr))`,
              }}
              role="img"
              aria-label={orderCount === 0
                ? t("noOrders")
                : foodOverview
                ? t("heatmapBucketSummary", { date: summaryDay, bucket: summaryPeriod, count: busiestCell.count, timezone })
                : t("heatmapSummary", {
                    date: summaryDay,
                    hour: hourLabel(busiestCell.row),
                    count: busiestCell.count,
                    timezone,
                  })}
            >
              <span aria-hidden="true" />
              {days.map((date) => {
                const dateValue = utcDate(date);
                return (
                  <span key={date} className="text-center text-[10px] font-medium leading-4 text-muted-foreground">
                    {weekdayFormatter.format(dateValue)}
                  </span>
                );
              })}
              {heatRows.map((row, rowIndex) => (
                <div key={row.key} className="contents">
                  <span className={`self-center text-right ${foodOverview ? "text-[10px] leading-4" : "text-[10px] leading-3"} text-muted-foreground`}>
                    {row.label}
                  </span>
                  {days.map((date, day) => {
                    const count = row.counts[day] ?? 0;
                    const level = heatLevel(count);
                    return (
                      <motion.span
                        key={`${date}-${row.key}`}
                        title={foodOverview
                          ? t("heatBucketCell", { date, bucket: row.label, count, timezone })
                          : t("heatCell", { date, hour: hourLabel(rowIndex), count, timezone })}
                        className={`${foodOverview ? "flex h-9 items-center justify-center rounded-md text-[10px] font-semibold tabular-nums sm:text-xs" : "h-2.5 rounded-[3px]"} ${heatClasses[level]} ${foodOverview ? (level >= 4 ? "text-white dark:text-zinc-950" : "text-foreground") : ""}`}
                        initial={reduceMotion ? false : { opacity: 0.45, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={reduceMotion ? { duration: 0 } : { duration: 0.3, delay: (rowIndex * 7 + day) * 0.012 }}
                        aria-hidden="true"
                      >
                        {foodOverview ? count : null}
                      </motion.span>
                    );
                  })}
                </div>
              ))}
            </div>

            <p className="text-xs text-muted-foreground">
              {foodOverview ? t("orderBucketNote", { timezone }) : t("orderTimeNote", { timezone })}
            </p>
            <div className="sr-only">
              <table>
                <caption>{foodOverview ? t("accessibleBucketHeatmap") : t("accessibleHeatmap")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{foodOverview ? t("timeBlock") : t("hour")}</th>
                    {days.map((date) => (
                      <th key={date} scope="col">{date}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {heatRows.map((row, rowIndex) => (
                    <tr key={row.key}>
                      <th scope="row">{foodOverview ? row.label : hourLabel(rowIndex)}</th>
                      {days.map((date, day) => (
                        <td key={date}>{row.counts[day] ?? 0}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
