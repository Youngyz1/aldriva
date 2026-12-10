"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import {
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
import { AttentionCard } from "./AttentionCard";
import { CountUpMetric } from "./CountUpMetric";
import { SalesAnalyticsSection, type SalesSeries } from "./SalesAnalyticsSection";

interface CurrencyMetric {
  currency: string;
  current: number;
  previous: number;
}

interface CountMetric {
  current: number;
  previous: number;
}

interface FoodBusinessOverviewProps {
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
}

function DeltaLabel({
  current,
  previous,
  currency,
}: {
  current: number;
  previous: number;
  currency?: string;
}) {
  const t = useTranslations("Overview.foodOverview");
  const locale = useLocale();
  const delta = current - previous;
  const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
  const magnitude = currency
    ? formatMoney(Math.abs(delta), currency, locale)
    : new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.abs(delta));
  const tone = delta > 0
    ? "text-emerald-700 dark:text-emerald-300"
    : delta < 0
    ? "text-red-700 dark:text-red-300"
    : "text-muted-foreground";

  return (
    <span className={`text-xs font-medium ${tone}`}>
      {sign}{magnitude} · {t("vsPreviousPeriod")}
    </span>
  );
}

function MetricTile({
  label,
  values,
  count,
  unavailable,
  tone = "neutral",
  index,
}: {
  label: string;
  values?: CurrencyMetric[] | null;
  count?: CountMetric | null;
  unavailable?: boolean;
  tone?: "orange" | "dark" | "neutral";
  index: number;
}) {
  const reduceMotion = useReducedMotion();
  const tileTone = tone === "orange"
    ? "border-transparent bg-primary text-primary-foreground"
    : tone === "dark"
    ? "border-transparent bg-zinc-950 text-white dark:bg-zinc-900 dark:text-zinc-100"
    : "border-border bg-card text-card-foreground";
  const mutedTone = tone === "neutral" ? "text-muted-foreground" : "text-current/75";

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0 } : { duration: 0.32, delay: index * 0.04 }}
      className={`min-h-32 rounded-xl border p-4 sm:p-5 ${tileTone}`}
    >
      <p className={`text-sm font-medium ${mutedTone}`}>{label}</p>
      {unavailable ? (
        <p className="mt-3 text-3xl font-semibold tracking-tight">—</p>
      ) : count ? (
        <>
          <p className="mt-3 text-3xl font-semibold leading-none tracking-tight tabular-nums">
            <CountUpMetric value={count.current} format="count" className="tabular-nums" />
          </p>
          <div className="mt-3 flex flex-col gap-1">
            <DeltaLabel current={count.current} previous={count.previous} />
          </div>
        </>
      ) : values && values.length > 0 ? (
        <div className="mt-3 space-y-2">
          {values.map((entry) => (
            <div key={entry.currency} className="min-w-0">
              <div className="flex items-baseline justify-between gap-2">
                <span className={`text-xs font-medium ${mutedTone}`}>{entry.currency}</span>
                <p className="truncate text-2xl font-semibold leading-tight tracking-tight tabular-nums">
                  <CountUpMetric value={entry.current} format="money" currency={entry.currency} />
                </p>
              </div>
              <DeltaLabel current={entry.current} previous={entry.previous} currency={entry.currency} />
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-3xl font-semibold tracking-tight">—</p>
      )}
    </motion.div>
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
    <div className="border-t border-border py-3">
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
    <section className="rounded-xl border border-border bg-card text-card-foreground" aria-labelledby="food-latest-orders-title">
      <div className="flex items-center justify-between gap-3 px-4 py-4 sm:px-5">
        <h2 id="food-latest-orders-title" className="text-base font-semibold text-foreground">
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

export function FoodBusinessOverview({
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
}: FoodBusinessOverviewProps) {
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

  return (
    <div className="space-y-6">
      {attentionItems.length > 0 && (
        <motion.div {...entranceProps(0)}>
          <AttentionCard items={attentionItems} organizerId={organizerId} />
        </motion.div>
      )}

      {(hasOrdersFeature || hasReservationsFeature) && (
        <motion.section {...entranceProps(0.04)} aria-label={t("metrics")}>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            {hasOrdersFeature && <MetricTile label={t("sales")} values={salesMetrics} unavailable={!salesMetrics} tone="orange" index={0} />}
            {hasOrdersFeature && <MetricTile label={t("orders")} count={orderMetrics} unavailable={!orderMetrics} tone="neutral" index={1} />}
            {hasOrdersFeature && <MetricTile label={t("averageOrder")} values={averageMetrics} unavailable={!averageMetrics} tone="neutral" index={2} />}
            {hasReservationsFeature && (
              <MetricTile label={t("reservations")} count={reservationMetrics} unavailable={!reservationMetrics} tone="dark" index={3} />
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
          />
        ) : (
          <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
            {t("analyticsUnavailable")}
          </p>
        )
      )}

      <motion.div {...entranceProps(0.12)} className="grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        {hasOrdersFeature && <LatestOrders organizerId={organizerId} businessId={businessId} orders={recentOrders} timezone={timezone} />}

        <section className="rounded-xl border border-border bg-card px-4 text-card-foreground sm:px-5" aria-labelledby="food-links-title">
          <h2 id="food-links-title" className="py-4 text-base font-semibold text-foreground">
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
          <WebsiteRow organizerId={organizerId} slug={websiteSlug} published={websitePublished} canEdit={canEditWebsite} />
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
      </motion.div>
    </div>
  );
}
