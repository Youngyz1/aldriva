import { Suspense } from "react";
import { cookies } from "next/headers";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireAdmin } from "@/lib/auth";
import PageHeader from "@/components/admin/PageHeader";
import { loadAdminAnalytics, NO_ORGANIZER_ID } from "@/lib/admin/analytics-data";
import { DEVICE_TIMEZONE_COOKIE, resolveDeviceOrSavedTimezone } from "@/lib/date-timezone";
import { formatMoney } from "@/lib/money";
import type { CurrencyComparison } from "@/lib/analytics/business/types";
import { OverviewTile } from "@/components/dashboard/overview/OverviewTile";
import {
  OVERVIEW_TILE_COUNT_CLASS,
  overviewTileMutedClass,
} from "@/components/dashboard/overview/overview-tile-styles";

function DeltaText({
  current,
  previous,
  tone = "light",
}: {
  current: number;
  previous: number;
  tone?: "light" | "dark";
}) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0 || current <= 0) {
    return null;
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return null;
  return (
    <span
      className={`text-xs font-semibold tabular-nums ${
        tone === "dark"
          ? pct > 0
            ? "text-emerald-400"
            : "text-rose-400"
          : pct > 0
            ? "text-emerald-600 dark:text-emerald-400"
            : "text-rose-600 dark:text-rose-400"
      }`}
    >
      {pct > 0 ? "+" : ""}
      {pct}%
    </span>
  );
}

function MoneyList({
  items,
  locale,
  emptyLabel,
  tone = "light",
}: {
  items: CurrencyComparison[];
  locale: string;
  emptyLabel: string;
  tone?: "light" | "dark";
}) {
  const nonZero = items.filter((item) => item.current > 0);
  if (nonZero.length === 0) {
    return (
      <p
        className={`text-sm ${
          tone === "dark" ? "text-zinc-300" : "text-zinc-500 dark:text-zinc-400"
        }`}
      >
        {emptyLabel}
      </p>
    );
  }
  return (
    <ul className="space-y-1.5">
      {nonZero.map((item) => (
        <li key={item.currency} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span
            className={`text-base font-bold tabular-nums ${
              tone === "dark"
                ? "text-white"
                : "text-zinc-950 dark:text-zinc-100"
            }`}
          >
            {formatMoney(item.current, item.currency, locale)}
          </span>
          <DeltaText current={item.current} previous={item.previous} tone={tone} />
        </li>
      ))}
    </ul>
  );
}

function CountStat({
  label,
  value,
  previous,
}: {
  label: string;
  value: number;
  previous: number;
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        {label}
      </p>
      <p className="mt-0.5 flex items-baseline gap-2">
        <span className="text-xl font-black tabular-nums text-zinc-950 dark:text-zinc-100">
          {value.toLocaleString("en-US")}
        </span>
        <DeltaText current={value} previous={previous} />
      </p>
    </div>
  );
}

function MoneyStack({
  items,
  locale,
}: {
  items: Array<{ currency: string; amount: number }>;
  locale: string;
}) {
  const nonZero = items.filter((item) => item.amount > 0);
  if (nonZero.length === 0) return <span className="text-zinc-400">—</span>;
  return (
    <span className="block space-y-0.5">
      {nonZero.map((item) => (
        <span
          key={item.currency}
          className="block text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100"
        >
          {formatMoney(item.amount, item.currency, locale)}
        </span>
      ))}
    </span>
  );
}

function MiniSeriesCard({
  title,
  points,
  emptyLabel,
}: {
  title: string;
  points: Array<{ dateKey: string; label: string; value: number }>;
  emptyLabel: string;
}) {
  const max = Math.max(0, ...points.map((p) => p.value));
  const hasAny = points.some((p) => p.value > 0);
  const total = points.reduce((s, p) => s + p.value, 0);

  return (
    <section className="rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950 space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
        <span className="text-xs font-bold tabular-nums text-zinc-500 dark:text-zinc-400">
          {total.toLocaleString("en-US")}
        </span>
      </div>
      {!hasAny ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">{emptyLabel}</p>
      ) : (
        <div className="space-y-1.5">
          <div className="h-28 flex items-end gap-1 pt-2">
            {points.map((pt) => {
              const pct = max > 0 ? Math.max(pt.value > 0 ? 8 : 2, Math.round((pt.value / max) * 100)) : 2;
              return (
                <div
                  key={pt.dateKey}
                  title={`${pt.label}: ${pt.value}`}
                  className="flex-1 h-full flex flex-col justify-end min-w-0"
                >
                  <div
                    style={{ height: `${pct}%` }}
                    className={`w-full rounded-t-sm ${
                      pt.value > 0 ? "bg-[#ea580c]" : "bg-zinc-100 dark:bg-zinc-800/70"
                    }`}
                  />
                </div>
              );
            })}
          </div>
          <div className="flex justify-between text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
            <span>{points[0]?.label ?? ""}</span>
            <span>{points[points.length - 1]?.label ?? ""}</span>
          </div>
        </div>
      )}
    </section>
  );
}

function AdminAnalyticsSkeleton() {
  return (
    <div className="w-full space-y-6 animate-pulse">
      <div className="h-10 w-64 rounded-xl bg-zinc-200 dark:bg-zinc-800" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-32 rounded-[22px] bg-zinc-200 dark:bg-zinc-800" />
        ))}
      </div>
      <div className="h-64 rounded-[22px] bg-zinc-200 dark:bg-zinc-800" />
    </div>
  );
}

export default function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  return (
    <Suspense fallback={<AdminAnalyticsSkeleton />}>
      <AdminAnalyticsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AdminAnalyticsContent({
  searchParams,
}: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await requireAdmin();

  const [t, tp, locale, sp, cookieStore] = await Promise.all([
    getTranslations("AdminAnalytics"),
    getTranslations("EntityAnalytics"),
    getLocale(),
    searchParams ? searchParams : Promise.resolve({} as Record<string, string | string[] | undefined>),
    cookies(),
  ]);

  const timezone = resolveDeviceOrSavedTimezone(
    [],
    cookieStore.get(DEVICE_TIMEZONE_COOKIE)?.value
  );
  const data = await loadAdminAnalytics(sp.days, timezone);
  const moneyLocale = locale === "fr" ? "fr-FR" : "en-US";
  const rawTab = typeof sp.tab === "string" ? sp.tab : "platform";
  const activeTab: "platform" | "organizers" =
    rawTab === "organizers" ? "organizers" : "platform";

  const periodOptions = [
    { days: 1, label: tp("periodToday") },
    { days: 7, label: tp("period7d") },
    { days: 30, label: tp("period30d") },
    { days: 90, label: tp("period90d") },
  ] as const;

  const topOrganizers = data.organizers;

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageHeader
          eyebrow={t("eyebrow")}
          title={t("title")}
          description={activeTab === "platform" ? t("platformSubtitle") : t("subtitle")}
        />

        <div className="inline-flex items-center rounded-full border border-zinc-200 bg-white p-1 gap-1 dark:border-zinc-800 dark:bg-zinc-950">
          <Link
            href={`?tab=platform&days=${data.periodDays}`}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
              activeTab === "platform"
                ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
            }`}
          >
            {t("tabPlatform")}
          </Link>
          <Link
            href={`?tab=organizers&days=${data.periodDays}`}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
              activeTab === "organizers"
                ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
            }`}
          >
            {t("tabOrganizers")}
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white p-1 dark:border-zinc-800 dark:bg-zinc-950">
          {periodOptions.map((opt) => (
            <Link
              key={opt.days}
              href={`?tab=${activeTab}&days=${opt.days}`}
              aria-current={data.periodDays === opt.days ? "true" : undefined}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition sm:text-sm ${
                data.periodDays === opt.days
                  ? "bg-[#ea580c] text-white"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-900"
              }`}
            >
              {opt.label}
            </Link>
          ))}
        </div>
        <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          {data.currentStartDateKey} – {data.currentEndDateKey} · {data.timezone}
        </p>
      </div>

      {data.approximate && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          {t("approximate")}
        </p>
      )}

      {activeTab === "platform" ? (
        <div className="space-y-6">
          {/* Active vs Inactive Organizers + Fundraising Volume */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <OverviewTile label={t("activeOrganizers")} tone="orange" index={0}>
              <p className={OVERVIEW_TILE_COUNT_CLASS}>
                {data.activeOrganizersCount.toLocaleString(moneyLocale)}
              </p>
              <p className={`mt-1 text-xs ${overviewTileMutedClass("orange")}`}>
                {t("inactiveOrganizers")}: {data.inactiveOrganizersCount.toLocaleString(moneyLocale)}
              </p>
            </OverviewTile>

            <OverviewTile label={t("newUsers")} tone="neutral" index={1}>
              <p className={OVERVIEW_TILE_COUNT_CLASS}>
                {data.newUsersCount.toLocaleString(moneyLocale)}
              </p>
              <DeltaText current={data.newUsersCount} previous={data.previousNewUsersCount} />
            </OverviewTile>

            <OverviewTile label={t("newOrganizers")} tone="neutral" index={2}>
              <p className={OVERVIEW_TILE_COUNT_CLASS}>
                {data.newOrganizersCount.toLocaleString(moneyLocale)}
              </p>
              <DeltaText
                current={data.newOrganizersCount}
                previous={data.previousNewOrganizersCount}
              />
            </OverviewTile>

            <OverviewTile label={t("fundraisingVolume")} tone="dark" index={3}>
              <MoneyList
                items={data.donationsByCurrency}
                locale={moneyLocale}
                emptyLabel={t("noData")}
                tone="dark"
              />
            </OverviewTile>
          </div>

          {/* Over-time charts: users, organizers, businesses, events, fundraisers */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <MiniSeriesCard
              title={t("newUsers")}
              points={data.platformSeries.map((p) => ({
                dateKey: p.dateKey,
                label: p.label,
                value: p.users,
              }))}
              emptyLabel={t("noData")}
            />
            <MiniSeriesCard
              title={t("newOrganizers")}
              points={data.platformSeries.map((p) => ({
                dateKey: p.dateKey,
                label: p.label,
                value: p.organizers,
              }))}
              emptyLabel={t("noData")}
            />
            <MiniSeriesCard
              title={t("newBusinesses")}
              points={data.platformSeries.map((p) => ({
                dateKey: p.dateKey,
                label: p.label,
                value: p.businesses,
              }))}
              emptyLabel={t("noData")}
            />
            <MiniSeriesCard
              title={t("newEvents")}
              points={data.platformSeries.map((p) => ({
                dateKey: p.dateKey,
                label: p.label,
                value: p.events,
              }))}
              emptyLabel={t("noData")}
            />
            <MiniSeriesCard
              title={t("newFundraisers")}
              points={data.platformSeries.map((p) => ({
                dateKey: p.dateKey,
                label: p.label,
                value: p.fundraisers,
              }))}
              emptyLabel={t("noData")}
            />
            <MiniSeriesCard
              title={t("donationsOverTime")}
              points={data.donationDailySeries.map((p) => ({
                dateKey: p.dateKey,
                label: p.label,
                value: p.count,
              }))}
              emptyLabel={t("noData")}
            />
          </div>

          {/* Top fundraisers (moved from Overview, real currencies) */}
          <section className="rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950 space-y-4">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {t("topFundraisers")}
            </h2>
            {data.topFundraisers.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("noData")}</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {data.topFundraisers.map((f) => (
                  <li key={f.id} className="py-2.5 first:pt-0 last:pb-0">
                    <Link
                      href={`/admin/fundraisers/${f.id}`}
                      className="flex flex-wrap items-baseline justify-between gap-3 hover:opacity-80"
                    >
                      <span className="min-w-0 truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                        {f.title}
                      </span>
                      <span className="shrink-0 text-xs font-semibold tabular-nums text-zinc-600 dark:text-zinc-300">
                        {f.raisedByCurrency.length > 0
                          ? f.raisedByCurrency
                              .map((c) => formatMoney(c.amount, c.currency, moneyLocale))
                              .join(" · ")
                          : "—"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <section className="rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
              <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900 dark:text-zinc-100">
                {t("sales")}
              </h2>
              <div className="mt-3">
                <MoneyList items={data.salesByCurrency} locale={moneyLocale} emptyLabel={t("noData")} />
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4 border-t border-zinc-100 pt-4 dark:border-zinc-800 sm:grid-cols-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                    {t("orderSales")}
                  </p>
                  <div className="mt-1">
                    <MoneyList items={data.orderSalesByCurrency} locale={moneyLocale} emptyLabel="—" />
                  </div>
                  <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                    {t("paidOfOrders", {
                      paid: data.paidOrdersCount.toLocaleString("en-US"),
                      total: data.ordersCount.toLocaleString("en-US"),
                    })}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                    {t("posSales")}
                  </p>
                  <div className="mt-1">
                    <MoneyList items={data.posSalesByCurrency} locale={moneyLocale} emptyLabel="—" />
                  </div>
                  <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                    {data.posSalesCount.toLocaleString("en-US")}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                    {t("shopSales")}
                  </p>
                  <div className="mt-1">
                    <MoneyList items={data.shopSalesByCurrency} locale={moneyLocale} emptyLabel="—" />
                  </div>
                  <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                    {data.shopOrdersCount.toLocaleString("en-US")}
                  </p>
                </div>
              </div>
            </section>

            <section className="rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
              <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900 dark:text-zinc-100">
                {t("bookings")}
              </h2>
              <div className="mt-3 grid grid-cols-3 gap-4">
                <CountStat label={t("reservations")} value={data.reservationsCount} previous={0} />
                <CountStat label={t("rentalBookings")} value={data.rentalBookingsCount} previous={0} />
                <CountStat label={t("total")} value={data.bookingsCount} previous={data.previousBookingsCount} />
              </div>
              <div className="mt-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
                <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  {t("rentalRevenue")}
                </p>
                <div className="mt-1.5">
                  <MoneyList items={data.rentalRevenueByCurrency} locale={moneyLocale} emptyLabel={t("noData")} />
                </div>
              </div>
            </section>

            <section className="rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
              <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900 dark:text-zinc-100">
                {t("tickets")}
              </h2>
              <div className="mt-3">
                <CountStat label={t("ticketsSold")} value={data.ticketsQuantity} previous={data.previousTicketsQuantity} />
              </div>
              <div className="mt-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
                <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  {t("ticketRevenue")}
                </p>
                <div className="mt-1.5">
                  <MoneyList items={data.ticketsRevenueByCurrency} locale={moneyLocale} emptyLabel={t("noData")} />
                </div>
              </div>
            </section>

            <section className="rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
              <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900 dark:text-zinc-100">
                {t("donations")}
              </h2>
              <div className="mt-3">
                <CountStat label={t("donations")} value={data.donationsCount} previous={data.previousDonationsCount} />
              </div>
              <div className="mt-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
                <MoneyList items={data.donationsByCurrency} locale={moneyLocale} emptyLabel={t("noData")} />
              </div>
            </section>
          </div>

          <section className="rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
            <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900 dark:text-zinc-100">
              {t("byOrganizer")}
            </h2>
            {topOrganizers.length === 0 ? (
              <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">{t("noData")}</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-160 border-collapse text-left">
                  <thead>
                    <tr className="border-b border-zinc-200 text-xs font-bold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                      <th scope="col" className="py-2 pr-4">{t("organizer")}</th>
                      <th scope="col" className="py-2 pr-4">{t("sales")}</th>
                      <th scope="col" className="py-2 pr-4">{t("orders")}</th>
                      <th scope="col" className="py-2 pr-4">{t("bookings")}</th>
                      <th scope="col" className="py-2 pr-4">{t("tickets")}</th>
                      <th scope="col" className="py-2 pr-4">{t("rentalRevenue")}</th>
                      <th scope="col" className="py-2">{t("donations")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topOrganizers.map((org) => (
                      <tr
                        key={org.id}
                        className="border-b border-zinc-100 align-top last:border-0 dark:border-zinc-800/80"
                      >
                        <td className="max-w-56 truncate py-2.5 pr-4 text-sm font-bold text-zinc-950 dark:text-zinc-100">
                          {org.id === NO_ORGANIZER_ID ? t("noOrganizer") : org.name}
                        </td>
                        <td className="py-2.5 pr-4">
                          <MoneyStack items={org.salesByCurrency} locale={moneyLocale} />
                        </td>
                        <td className="py-2.5 pr-4 text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {org.ordersCount.toLocaleString("en-US")}
                        </td>
                        <td className="py-2.5 pr-4 text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {org.bookingsCount.toLocaleString("en-US")}
                        </td>
                        <td className="py-2.5 pr-4">
                          <span className="block text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                            {org.ticketsQuantity.toLocaleString("en-US")}
                          </span>
                          <MoneyStack items={org.ticketsRevenueByCurrency} locale={moneyLocale} />
                        </td>
                        <td className="py-2.5 pr-4">
                          <MoneyStack items={org.rentalRevenueByCurrency} locale={moneyLocale} />
                        </td>
                        <td className="py-2.5">
                          <span className="block text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                            {org.donationsCount.toLocaleString("en-US")}
                          </span>
                          <MoneyStack items={org.donationsByCurrency} locale={moneyLocale} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
