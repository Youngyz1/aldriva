"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  IconAlertTriangle,
  IconArrowRight,
  IconChevronRight,
  IconCircleCheck,
  IconClock,
  IconDownload,
  IconHeart,
  IconHeartHandshake,
  IconSpeakerphone,
  IconTrendingUp,
} from "@tabler/icons-react";
import { formatMoney } from "@/lib/money";
import type { CurrencyTotal, CumulativeDayPoint } from "@/lib/fundraiser-dashboard";
import FundraisingProgressRing from "@/components/ui/FundraisingProgressRing";
import FundraiserHeaderActions from "@/components/fundraisers/FundraiserHeaderActions.client";
import { CountUpMetric } from "@/components/dashboard/overview/CountUpMetric";

export interface FundraiserRecentDonation {
  id: string;
  donorName: string;
  amount: number;
  currency: string;
  createdAt: string | null;
}

export interface FundraiserOverviewProps {
  fundraiserId: string;
  title: string;
  slug: string;
  status: "completed" | "behind" | "ahead" | "paused" | "on_track";
  healthScore: number;
  goal: number;
  pctFunded: number;
  daysLeft: number;
  totalsPerCurrency: CurrencyTotal[];
  primaryCurrency: string;
  cfaQualifier: boolean;
  donationCount: number;
  todayCount: number;
  donorCount: number;
  averageDonation: number;
  recommended: {
    label: string;
    reason: string;
    urgency: "high" | "medium" | "low";
    href: string;
  };
  dailySeries: CumulativeDayPoint[];
  avgDailyPace: number;
  dailyPaceRequired: number | null;
  projectedFinishIso: string | null;
  recentDonations: FundraiserRecentDonation[];
  beneficiary: { name: string; type: string } | null;
  periodDays?: number;
}

function StatusBadge({
  status,
  healthScore,
}: {
  status: FundraiserOverviewProps["status"];
  healthScore: number;
}) {
  const t = useTranslations("Overview.fundraiserOverview");
  const meta =
    status === "completed"
      ? {
          label: t("statusCompleted"),
          cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
          Icon: IconCircleCheck,
        }
      : status === "behind" && healthScore < 35
      ? {
          label: t("statusCritical"),
          cls: "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/25",
          Icon: IconAlertTriangle,
        }
      : status === "behind"
      ? {
          label: t("statusBehind"),
          cls: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/25",
          Icon: IconAlertTriangle,
        }
      : status === "paused"
      ? {
          label: t("statusPaused"),
          cls: "bg-muted text-muted-foreground border-border",
          Icon: IconClock,
        }
      : {
          label: t("statusOnTrack"),
          cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
          Icon: IconTrendingUp,
        };

  const Icon = meta.Icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.cls}`}>
      <Icon className="h-3.5 w-3.5" />
      <span>{meta.label}</span>
    </span>
  );
}

export function FundraiserOverviewClient({
  fundraiserId,
  title,
  slug,
  status,
  healthScore,
  goal,
  pctFunded,
  daysLeft,
  totalsPerCurrency,
  primaryCurrency,
  cfaQualifier,
  donationCount,
  todayCount,
  donorCount,
  averageDonation,
  recommended,
  dailySeries,
  avgDailyPace,
  dailyPaceRequired,
  projectedFinishIso,
  recentDonations,
  beneficiary,
  periodDays = 7,
}: FundraiserOverviewProps) {
  const t = useTranslations("Overview.fundraiserOverview");
  const locale = useLocale();
  const [chartTab, setChartTab] = useState<"donations" | "avg_gift">("donations");

  const fmtPrimary = (v: number) =>
    formatMoney(v, primaryCurrency, locale === "fr" ? "fr-FR" : "en-US", { cfaQualifier });

  const primaryTotal = totalsPerCurrency[0]?.total ?? 0;

  // Series arrives already windowed by the selected period (daily keys, or
  // weekday totals for 30/90 days).
  const chartDays = dailySeries.map((d) => ({
    date: d.date,
    value:
      chartTab === "avg_gift"
        ? d.count > 0
          ? Math.round((d.dayAmount / d.count) * 100) / 100
          : 0
        : d.dayAmount,
    count: d.count,
  }));
  const maxChartVal = Math.max(...chartDays.map((d) => d.value), 1);
  const hasChartData = chartDays.some((d) => d.value > 0);

  const attentionTone =
    recommended.urgency === "high"
      ? "border-l-red-600 bg-red-500/10 text-red-800 dark:text-red-300"
      : recommended.urgency === "medium"
      ? "border-l-amber-500 bg-amber-500/10 text-amber-900 dark:text-amber-300"
      : "border-l-primary bg-card text-foreground";

  const projectedFinishText =
    status === "completed"
      ? t("goalReached")
      : !projectedFinishIso
      ? t("notEnoughData")
      : new Intl.DateTimeFormat(locale, {
          month: "short",
          day: "numeric",
          year: "numeric",
        }).format(new Date(projectedFinishIso));

  return (
    <div className="w-full space-y-5 pb-8">
      {/* 1. Title, status, Share, View Page, Edit */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="truncate text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {title}
            </h1>
            <StatusBadge status={status} healthScore={healthScore} />
          </div>
          {totalsPerCurrency.length > 1 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold tabular-nums text-muted-foreground">
              {totalsPerCurrency.map((cur) => (
                <span key={cur.currency}>
                  {formatMoney(cur.total, cur.currency, locale === "fr" ? "fr-FR" : "en-US", {
                    cfaQualifier,
                  })}{" "}
                  · {cur.count}
                </span>
              ))}
            </div>
          )}
        </div>

        <FundraiserHeaderActions fundraiserId={fundraiserId} slug={slug} />
      </header>

      {/* 2. Needs attention: recommended action as a slim strip */}
      <Link
        href={recommended.href}
        className={`flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-border border-l-4 px-5 py-3.5 transition hover:opacity-95 ${attentionTone}`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="shrink-0 text-xs font-bold uppercase tracking-wider opacity-80">
            {t("needsAttention")}
          </span>
          <span className="truncate text-sm font-medium">{recommended.reason}</span>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground">
          <span>{recommended.label}</span>
          <IconArrowRight className="h-3.5 w-3.5" />
        </span>
      </Link>

      {/* 3. Tiles: Raised (orange, with goal bar & days left), Donations, Donors, Average donation (near-black) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Tile 1: Raised (orange primary with goal bar + days left) */}
        <div className="flex flex-col justify-between rounded-[22px] bg-primary p-5 text-primary-foreground">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-primary-foreground/80">
              {t("raised")}
            </span>
            <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold tabular-nums">
              {t("daysLeft", { days: daysLeft })}
            </span>
          </div>
          <div className="mt-2">
            <p className="text-3xl font-bold tracking-tight tabular-nums">
              {fmtPrimary(primaryTotal)}
            </p>
            <p className="mt-0.5 text-xs text-primary-foreground/80">
              {goal > 0 ? t("goalOf", { goal: fmtPrimary(goal) }) : "—"} · {pctFunded}%
            </p>
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/25">
            <div
              className="h-full rounded-full bg-white transition-all duration-500"
              style={{ width: `${Math.min(pctFunded, 100)}%` }}
            />
          </div>
        </div>

        {/* Tile 2: Donations */}
        <Link
          href={`/dashboard/fundraisers/${fundraiserId}/donations`}
          className="flex flex-col justify-between rounded-[22px] border border-border bg-card p-5 text-card-foreground transition hover:border-primary/40"
        >
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t("donations")}
          </span>
          <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
            <CountUpMetric value={donationCount} format="count" />
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("todayGifts", { count: todayCount })}
          </p>
        </Link>

        {/* Tile 3: Donors */}
        <Link
          href={`/dashboard/fundraisers/${fundraiserId}/donors`}
          className="flex flex-col justify-between rounded-[22px] border border-border bg-card p-5 text-card-foreground transition hover:border-primary/40"
        >
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t("donors")}
          </span>
          <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
            <CountUpMetric value={donorCount} format="count" />
          </p>
          <p className="mt-2 text-xs text-muted-foreground">{t("uniqueGivers")}</p>
        </Link>

        {/* Tile 4: Average donation (near-black contrast) */}
        <div className="flex flex-col justify-between rounded-[22px] bg-zinc-950 p-5 text-white dark:bg-zinc-900 dark:ring-1 dark:ring-border">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            {t("averageDonation")}
          </span>
          <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
            {fmtPrimary(averageDonation)}
          </p>
          <p className="mt-2 text-xs text-zinc-400">{t("perGift")}</p>
        </div>
      </div>

      {/* 4. Bar chart (Donations / Average gift) beside Campaign health gauge (GREEN) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Bar chart */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                {chartTab === "donations" ? t("donationsChartTitle") : t("averageGiftChartTitle")}
              </h2>
              <p className="text-xs text-muted-foreground">
                {t("chartSubtitle", { currency: primaryCurrency })}
                {periodDays >= 30 ? ` · ${t("byWeekday")}` : ""}
              </p>
            </div>
            <div className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 p-1">
              <button
                type="button"
                onClick={() => setChartTab("donations")}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  chartTab === "donations"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("donationsChartTitle")}
              </button>
              <button
                type="button"
                onClick={() => setChartTab("avg_gift")}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  chartTab === "avg_gift"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("averageGiftChartTitle")}
              </button>
            </div>
          </div>

          <div className="mt-3 inline-flex items-center rounded-full border border-border bg-muted/50 p-1 gap-1">
            {(
              [
                { days: 1, label: t("periodToday") },
                { days: 7, label: t("period7d") },
                { days: 30, label: t("period30d") },
                { days: 90, label: t("period90d") },
              ] as const
            ).map((opt) => (
              <Link
                key={opt.days}
                href={`?days=${opt.days}`}
                aria-current={periodDays === opt.days ? "true" : undefined}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  periodDays === opt.days
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </Link>
            ))}
          </div>

          {!hasChartData ? (
            <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
              {t("noChartData")}
            </div>
          ) : (
            <div className="mt-6 flex h-48 items-end gap-1.5 sm:gap-2.5">
              {chartDays.map((pt) => {
                const pct =
                  pt.value > 0 ? Math.max(10, Math.round((pt.value / maxChartVal) * 100)) : 4;
                return (
                  <div
                    key={pt.date}
                    title={`${pt.date}: ${fmtPrimary(pt.value)}`}
                    className="group flex min-w-0 flex-1 flex-col items-center gap-1.5"
                  >
                    <span className="max-w-full truncate text-[10px] font-semibold tabular-nums text-muted-foreground">
                      {pt.value > 0 ? fmtPrimary(pt.value) : ""}
                    </span>
                    <div className="flex h-32 w-full items-end">
                      <div
                        style={{ height: `${pct}%` }}
                        className={`w-full rounded-t-xl transition-all ${
                          pt.value > 0 ? "bg-primary group-hover:opacity-90" : "bg-muted"
                        }`}
                      />
                    </div>
                    <span className="truncate text-[10px] font-medium text-muted-foreground">
                      {pt.date}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Campaign health gauge — GREEN */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="text-base font-semibold text-foreground">{t("campaignHealth")}</h2>
            <StatusBadge status={status} healthScore={healthScore} />
          </div>

          <div className="mt-5 flex flex-col items-center gap-5 sm:flex-row">
            <div className="shrink-0">
              <FundraisingProgressRing
                raised={primaryTotal}
                goal={goal || 1}
                size={120}
                strokeWidth={10}
                showDetails
                currency={primaryCurrency}
                progressColor="#16a34a"
                trackColor="rgba(22, 163, 74, 0.18)"
                textColor="text-foreground"
              />
            </div>

            <dl className="grid flex-1 grid-cols-2 gap-4">
              <div>
                <dt className="text-xs text-muted-foreground">{t("healthScore")}</dt>
                <dd className="mt-0.5 text-sm font-bold tabular-nums text-foreground">
                  {healthScore}/100
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("projectedFinish")}</dt>
                <dd className="mt-0.5 truncate text-sm font-bold text-foreground">
                  {projectedFinishText}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("currentPace")}</dt>
                <dd className="mt-0.5 text-sm font-bold tabular-nums text-foreground">
                  {fmtPrimary(avgDailyPace)}
                  {t("perDay")}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("requiredPace")}</dt>
                <dd className="mt-0.5 text-sm font-bold tabular-nums text-foreground">
                  {dailyPaceRequired !== null ? `${fmtPrimary(dailyPaceRequired)}${t("perDay")}` : "—"}
                </dd>
              </div>
            </dl>
          </div>
        </section>
      </div>

      {/* 5. Recent donations beside short links, including beneficiary */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Recent donations */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="text-base font-semibold text-foreground">{t("recentDonations")}</h2>
            <Link
              href={`/dashboard/fundraisers/${fundraiserId}/donations`}
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              <span>{t("viewAll")}</span>
              <IconChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {recentDonations.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("noDonationsYet")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {recentDonations.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {d.donorName || t("anonymous")}
                    </p>
                    {d.createdAt && (
                      <p className="text-xs text-muted-foreground">
                        {new Intl.DateTimeFormat(locale, {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        }).format(new Date(d.createdAt))}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                    {formatMoney(
                      d.amount,
                      d.currency,
                      locale === "fr" ? "fr-FR" : "en-US",
                      { cfaQualifier }
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Short links, including beneficiary */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-5">
          <h2 className="border-b border-border pb-3 text-base font-semibold text-foreground">
            {t("quickLinks")}
          </h2>
          <div className="mt-2 divide-y divide-border">
            <Link
              href={`/dashboard/fundraisers/${fundraiserId}/updates`}
              className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
            >
              <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <IconSpeakerphone className="h-4 w-4" />
                </span>
                <span>{t("postUpdate")}</span>
              </span>
              <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
            </Link>

            <Link
              href={`/dashboard/fundraisers/${fundraiserId}/donations`}
              className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
            >
              <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-foreground">
                  <IconHeart className="h-4 w-4" />
                </span>
                <span>{t("viewDonations")}</span>
              </span>
              <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
            </Link>

            <a
              href={`/api/dashboard/donations/export?fundraiser_id=${fundraiserId}`}
              className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
            >
              <span className="flex items-center gap-3 text-sm font-medium text-foreground">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-foreground">
                  <IconDownload className="h-4 w-4" />
                </span>
                <span>{t("exportCsv")}</span>
              </span>
              <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
            </a>

            <Link
              href={`/dashboard/fundraisers/${fundraiserId}/beneficiaries`}
              className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <IconHeartHandshake className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">{t("beneficiary")}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {beneficiary
                      ? `${beneficiary.name} · ${beneficiary.type !== "self" ? beneficiary.type : t("selfBeneficiary")}`
                      : t("noBeneficiary")}
                  </span>
                </span>
              </span>
              <IconChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
