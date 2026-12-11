"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import {
  IconArrowDown,
  IconArrowUp,
  IconBook2,
  IconCheck,
  IconChefHat,
  IconCopy,
  IconExternalLink,
  IconGlobe,
  IconStar,
} from "@tabler/icons-react";
import { formatMoney } from "@/lib/money";
import type { AttentionItem, RecentOrderSummary } from "@/lib/overview-types";
import { NotificationBar } from "./NotificationBar";
import { CountUpMetric } from "./CountUpMetric";
import {
  OverviewTile,
  overviewTileMutedClass,
  OVERVIEW_TILE_COUNT_CLASS,
  OVERVIEW_TILE_MONEY_CLASS,
  type OverviewTileTone,
} from "./OverviewTile";
import { SalesAnalyticsSection, type SalesSeries } from "./SalesAnalyticsSection";

interface CurrencyMetric {
  currency: string;
  current: number;
  previous: number;
  series?: number[];
}

interface CountMetric {
  current: number;
  previous: number;
  series?: number[];
}

export interface OverviewProps {
  organizerId: string;
  businessId: string;
  businessName: string;
  timezone: string;
  attentionItems: AttentionItem[];
  hasOrdersFeature: boolean;
  hasReservationsFeature: boolean;
  hasMenuFeature: boolean;
  hasKitchenFeature: boolean;
  hasReviewsFeature: boolean;
  canEditWebsite: boolean;
  websiteSlug: string | null;
  websitePublished: boolean;
  salesMetrics: CurrencyMetric[] | null;
  averageMetrics: CurrencyMetric[] | null;
  orderMetrics: CountMetric | null;
  reservationMetrics: CountMetric | null;
  days: string[];
  salesByCurrency: SalesSeries[];
  ordersByHour: number[][];
  orderCount: number;
  analyticsAvailable: boolean;
  recentOrders: RecentOrderSummary[];
  bucketByWeekday?: boolean;
  periodKind?: string;
}

type TileTone = OverviewTileTone;

function DeltaLabel({
  current,
  previous,
  tone = "neutral",
}: {
  current: number;
  previous: number;
  tone?: TileTone;
}) {
  const t = useTranslations("Overview.foodOverview");
  const locale = useLocale();

  if (!Number.isFinite(previous) || previous <= 0 || !Number.isFinite(current) || current <= 0) {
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
      <span className={mutedClasses}>{t("vsPreviousPeriod")}</span>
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
    <svg viewBox="0 0 84 40" className="h-10 w-[84px] shrink-0 overflow-visible" aria-hidden="true">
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

function MetricTile({
  label,
  values,
  count,
  unavailable,
  tone = "neutral",
  chartType = "bars",
  index,
  className,
}: {
  label: string;
  values?: CurrencyMetric[] | null;
  count?: CountMetric | null;
  unavailable?: boolean;
  tone?: TileTone;
  chartType?: "spark" | "bars";
  index: number;
  className?: string;
}) {
  const mutedTone = overviewTileMutedClass(tone);

  const renderChart = (series?: number[]) => {
    if (!series || series.length === 0) return null;
    return chartType === "spark"
      ? <MiniSpark values={series} tone={tone} />
      : <MiniBars values={series} tone={tone} />;
  };

  return (
    <OverviewTile label={label} tone={tone} index={index} className={className}>
      {unavailable ? (
        <p className={`mt-3 ${OVERVIEW_TILE_COUNT_CLASS}`}>—</p>
      ) : count ? (
        <div className="mt-3 flex items-end justify-between gap-2">
          <div className="min-w-0">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>
              <CountUpMetric value={count.current} format="count" className="tabular-nums" />
            </p>
            <div className="mt-2.5 min-h-5">
              <DeltaLabel current={count.current} previous={count.previous} tone={tone} />
            </div>
          </div>
          <div className="hidden sm:block shrink-0">{renderChart(count.series)}</div>
        </div>
      ) : values && values.length > 0 ? (
        <div className="mt-3 space-y-2.5">
          {values.map((entry, entryIdx) => (
            <div key={entry.currency} className="flex items-end justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className={`text-xs font-medium ${mutedTone}`}>{entry.currency}</span>
                  <p className={OVERVIEW_TILE_MONEY_CLASS}>
                    <CountUpMetric value={entry.current} format="money" currency={entry.currency} />
                  </p>
                </div>
                <div className="mt-1.5 min-h-5">
                  <DeltaLabel current={entry.current} previous={entry.previous} tone={tone} />
                </div>
              </div>
              {entryIdx === 0 && <div className="hidden sm:block shrink-0">{renderChart(entry.series)}</div>}
            </div>
          ))}
        </div>
      ) : (
        <p className={`mt-3 ${OVERVIEW_TILE_COUNT_CLASS}`}>—</p>
      )}
    </OverviewTile>
  );
}

function FeatureRow({
  icon: Icon,
  title,
  description,
  href,
  actionLabel,
}: {
  icon: typeof IconBook2;
  title: string;
  description: string;
  href: string;
  actionLabel: string;
}) {
  return (
    <Link
      href={href}
      className="group flex min-h-16 items-center justify-between gap-3 border-t border-border py-3 first:border-t-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex min-w-0 items-center gap-3">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-foreground">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">{description}</span>
        </span>
      </span>
      <span className="shrink-0 text-sm font-semibold text-primary group-hover:underline">{actionLabel}</span>
    </Link>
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
  const t = useTranslations("Overview.foodOverview");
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
            <p className="text-sm font-semibold text-foreground">{t("website")}</p>
            <p className="truncate text-xs text-muted-foreground">
              {websitePath ? t("websitePublished") : t("websiteUnpublished")}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
          {canEdit && (
            <Link
              href={editHref}
              className="inline-flex min-h-10 items-center rounded-lg px-2 text-xs font-semibold text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("edit")}
            </Link>
          )}
          {published && websitePath && (
            <>
              <Link
                href={websitePath}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("view")}
                <IconExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={copyWebsiteLink}
                aria-label={t("copyWebsiteLink")}
                className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {copyState === "copied" ? <IconCheck className="h-4 w-4" aria-hidden="true" /> : <IconCopy className="h-4 w-4" aria-hidden="true" />}
                <span className="hidden sm:inline">{copyState === "copied" ? t("copied") : t("copyLink")}</span>
              </button>
            </>
          )}
        </div>
      </div>
      {copyState !== "idle" && (
        <p aria-live="polite" className="mt-1 pl-7 text-xs text-muted-foreground">
          {copyState === "copied" ? t("copied") : t("copyFailed")}
        </p>
      )}
    </div>
  );
}

function LatestOrders({
  organizerId,
  businessId,
  orders,
  timezone,
}: {
  organizerId: string;
  businessId: string;
  orders: RecentOrderSummary[];
  timezone: string;
}) {
  const t = useTranslations("Overview.foodOverview");
  const locale = useLocale();
  const orderStatus = {
    pending: t("status.pending"),
    accepted: t("status.accepted"),
    preparing: t("status.preparing"),
    ready: t("status.ready"),
    out_for_delivery: t("status.outForDelivery"),
    delivered: t("status.delivered"),
    completed: t("status.completed"),
    cancelled: t("status.cancelled"),
  } as Record<string, string>;
  const ordersHref = "/dashboard/org/" + organizerId + "/orders?business=" + encodeURIComponent(businessId);
  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  });

  return (
    <section className="rounded-[22px] border border-border bg-card text-card-foreground" aria-labelledby="overview-latest-orders-title">
      <div className="flex items-center justify-between gap-3 px-4 py-4 sm:px-5">
        <h2 id="overview-latest-orders-title" className="text-base font-semibold text-foreground">
          {t("latestOrders")}
        </h2>
        <Link
          href={ordersHref}
          className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("allOrders")}
        </Link>
      </div>
      {orders.length === 0 ? (
        <div className="border-t border-dashed border-border px-4 py-4 sm:px-5">
          <p className="text-sm font-medium text-foreground">{t("noOrders")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("noOrdersHint")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {orders.map((order) => {
            const createdAt = new Date(order.createdAt);
            const displayTime = Number.isNaN(createdAt.getTime()) ? "—" : timeFormatter.format(createdAt);
            return (
              <li key={order.id}>
                <Link
                  href={ordersHref}
                  className="flex min-h-[68px] items-center justify-between gap-3 px-4 py-3 transition hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {order.customerName || order.orderNumber}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <span>{order.orderNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span>{displayTime}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">
                        {orderStatus[order.status] ?? order.status}
                      </span>
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                    {formatMoney(order.totalAmount, order.currency, locale)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function Overview({
  organizerId,
  businessId,
  businessName,
  timezone,
  attentionItems,
  hasOrdersFeature,
  hasReservationsFeature,
  hasMenuFeature,
  hasKitchenFeature,
  hasReviewsFeature,
  canEditWebsite,
  websiteSlug,
  websitePublished,
  salesMetrics,
  averageMetrics,
  orderMetrics,
  reservationMetrics,
  days,
  salesByCurrency,
  ordersByHour,
  orderCount,
  analyticsAvailable,
  recentOrders,
  bucketByWeekday = false,
  periodKind,
}: OverviewProps) {
  const t = useTranslations("Overview.foodOverview");
  const reduceMotion = useReducedMotion();
  const entranceProps = (delay: number) => ({
    initial: reduceMotion ? false as const : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: reduceMotion ? { duration: 0 } : { duration: 0.35, delay },
  });
  const menuHref = "/dashboard/org/" + organizerId + "/menu";
  const kitchenHref = "/dashboard/org/" + organizerId + "/kitchen";
  const reviewsHref = "/dashboard/org/" + organizerId + "/reviews";
  const showWebsiteRow = canEditWebsite || (websitePublished && Boolean(websiteSlug));
  const showShortcuts = hasMenuFeature || hasKitchenFeature || showWebsiteRow || hasReviewsFeature;
  const tileCount = (hasOrdersFeature ? 3 : 0) + (hasReservationsFeature ? 1 : 0);
  const tilesGridClass =
    tileCount === 1
      ? "grid grid-cols-1 gap-3 sm:gap-4"
      : tileCount === 3
        ? "grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3"
        : "grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4";

  return (
    <div className="space-y-6">
      {attentionItems.length > 0 && (
        <motion.div {...entranceProps(0)}>
          <NotificationBar
            items={attentionItems.map((item) => ({
              id: item.id,
              title: item.title,
              description: item.description,
              href: item.href,
              iconKind: item.kind,
            }))}
            organizerId={organizerId}
            storageKey={`org:${organizerId}:${businessId}`}
          />
        </motion.div>
      )}

      {(hasOrdersFeature || hasReservationsFeature) && (
        <motion.section {...entranceProps(0.04)} aria-label={t("metrics")}>
          <div className={tilesGridClass}>
            {hasOrdersFeature && (
              <MetricTile
                label={t("sales")}
                values={salesMetrics}
                unavailable={!salesMetrics}
                tone="orange"
                chartType="spark"
                index={0}
              />
            )}
            {hasOrdersFeature && (
              <MetricTile
                label={t("orders")}
                count={orderMetrics}
                unavailable={!orderMetrics}
                tone="neutral"
                chartType="bars"
                index={1}
              />
            )}
            {hasOrdersFeature && (
              <MetricTile
                label={t("averageOrder")}
                values={averageMetrics}
                unavailable={!averageMetrics || averageMetrics.every((v) => v.current === 0)}
                tone="neutral"
                chartType="spark"
                index={2}
                className={tileCount === 3 ? "col-span-2 xl:col-span-1" : undefined}
              />
            )}
            {hasReservationsFeature && (
              <MetricTile
                label={t("reservations")}
                count={reservationMetrics}
                unavailable={!reservationMetrics}
                tone="dark"
                chartType="bars"
                index={3}
              />
            )}
          </div>
        </motion.section>
      )}

      {hasOrdersFeature && (
        analyticsAvailable ? (
          <SalesAnalyticsSection
            businessName={businessName}
            days={days}
            salesByCurrency={salesByCurrency}
            ordersByHour={ordersByHour}
            orderCount={orderCount}
            timezone={timezone}
            foodOverview
            bucketByWeekday={bucketByWeekday}
            periodKind={periodKind}
          />
        ) : (
          <p className="rounded-[22px] border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
            {t("analyticsUnavailable")}
          </p>
        )
      )}

      {(hasOrdersFeature || showShortcuts) && (
        <motion.div
          {...entranceProps(0.12)}
          className={`grid items-start gap-4 ${hasOrdersFeature && showShortcuts ? "lg:grid-cols-[3fr_2fr]" : ""}`}
        >
          {hasOrdersFeature && (
            <LatestOrders
              organizerId={organizerId}
              businessId={businessId}
              orders={recentOrders}
              timezone={timezone}
            />
          )}

          {showShortcuts && (
            <section
              className="rounded-[22px] border border-border bg-card px-4 text-card-foreground sm:px-5"
              aria-labelledby="overview-links-title"
            >
              <h2 id="overview-links-title" className="py-4 text-base font-semibold text-foreground">
                {t("shortcuts")}
              </h2>
              {hasMenuFeature && (
                <FeatureRow
                  icon={IconBook2}
                  title={t("menu")}
                  description={t("menuHint")}
                  href={menuHref}
                  actionLabel={t("manage")}
                />
              )}
              {hasKitchenFeature && (
                <FeatureRow
                  icon={IconChefHat}
                  title={t("kitchen")}
                  description={t("kitchenHint")}
                  href={kitchenHref}
                  actionLabel={t("open")}
                />
              )}
              {showWebsiteRow && (
                <WebsiteRow
                  organizerId={organizerId}
                  slug={websiteSlug}
                  published={websitePublished}
                  canEdit={canEditWebsite}
                />
              )}
              {hasReviewsFeature && (
                <FeatureRow
                  icon={IconStar}
                  title={t("reviews")}
                  description={t("reviewsHint")}
                  href={reviewsHref}
                  actionLabel={t("open")}
                />
              )}
            </section>
          )}
        </motion.div>
      )}
    </div>
  );
}
