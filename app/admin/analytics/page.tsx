import { cookies } from "next/headers";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import PageHeader from "@/components/admin/PageHeader";
import { loadAdminAnalytics, NO_ORGANIZER_ID } from "@/lib/admin/analytics-data";
import { DEVICE_TIMEZONE_COOKIE, resolveDeviceOrSavedTimezone } from "@/lib/date-timezone";
import { formatMoney } from "@/lib/money";
import type { CurrencyComparison } from "@/lib/analytics/business/types";

function DeltaText({ current, previous }: { current: number; previous: number }) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0 || current <= 0) {
    return null;
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return null;
  return (
    <span
      className={`text-xs font-semibold tabular-nums ${
        pct > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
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
}: {
  items: CurrencyComparison[];
  locale: string;
  emptyLabel: string;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-zinc-500">{emptyLabel}</p>;
  }
  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li key={item.currency} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-base font-bold tabular-nums text-zinc-950">
            {formatMoney(item.current, item.currency, locale)}
          </span>
          <DeltaText current={item.current} previous={item.previous} />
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
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{label}</p>
      <p className="mt-0.5 flex items-baseline gap-2">
        <span className="text-xl font-black tabular-nums text-zinc-950">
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
  if (items.length === 0) return <span className="text-zinc-400">—</span>;
  return (
    <span className="block space-y-0.5">
      {items.map((item) => (
        <span key={item.currency} className="block text-sm font-semibold tabular-nums text-zinc-900">
          {formatMoney(item.amount, item.currency, locale)}
        </span>
      ))}
    </span>
  );
}

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const t = await getTranslations("AdminAnalytics");
  const tp = await getTranslations("EntityAnalytics");
  const locale = await getLocale();
  const sp = searchParams ? await searchParams : {};
  const cookieStore = await cookies();
  const timezone = resolveDeviceOrSavedTimezone(
    [],
    cookieStore.get(DEVICE_TIMEZONE_COOKIE)?.value
  );
  const data = await loadAdminAnalytics(sp.days, timezone);
  const moneyLocale = locale === "fr" ? "fr-FR" : "en-US";

  const periodOptions = [
    { days: 1, label: tp("periodToday") },
    { days: 7, label: tp("period7d") },
    { days: 30, label: tp("period30d") },
    { days: 90, label: tp("period90d") },
  ] as const;

  const topOrganizers = data.organizers;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("subtitle")} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white p-1">
          {periodOptions.map((opt) => (
            <Link
              key={opt.days}
              href={`?days=${opt.days}`}
              aria-current={data.periodDays === opt.days ? "true" : undefined}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition sm:text-sm ${
                data.periodDays === opt.days
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              }`}
            >
              {opt.label}
            </Link>
          ))}
        </div>
        <p className="text-xs font-medium text-zinc-500">
          {data.currentStartDateKey} – {data.currentEndDateKey} · {data.timezone}
        </p>
      </div>

      {data.approximate && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-800">
          {t("approximate")}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900">{t("sales")}</h2>
          <div className="mt-3">
            <MoneyList items={data.salesByCurrency} locale={moneyLocale} emptyLabel={t("noData")} />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 border-t border-zinc-100 pt-4 sm:grid-cols-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                {t("orderSales")}
              </p>
              <div className="mt-1">
                <MoneyList items={data.orderSalesByCurrency} locale={moneyLocale} emptyLabel="—" />
              </div>
              <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                {data.paidOrdersCount.toLocaleString("en-US")} / {data.ordersCount.toLocaleString("en-US")} {t("orders")}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                {t("posSales")}
              </p>
              <div className="mt-1">
                <MoneyList items={data.posSalesByCurrency} locale={moneyLocale} emptyLabel="—" />
              </div>
              <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                {data.posSalesCount.toLocaleString("en-US")}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                {t("shopSales")}
              </p>
              <div className="mt-1">
                <MoneyList items={data.shopSalesByCurrency} locale={moneyLocale} emptyLabel="—" />
              </div>
              <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                {data.shopOrdersCount.toLocaleString("en-US")}
              </p>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900">{t("bookings")}</h2>
          <div className="mt-3 grid grid-cols-3 gap-4">
            <CountStat label={t("reservations")} value={data.reservationsCount} previous={0} />
            <CountStat label={t("rentalBookings")} value={data.rentalBookingsCount} previous={0} />
            <CountStat label={t("total")} value={data.bookingsCount} previous={data.previousBookingsCount} />
          </div>
          <div className="mt-4 border-t border-zinc-100 pt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{t("rentalRevenue")}</p>
            <div className="mt-1.5">
              <MoneyList items={data.rentalRevenueByCurrency} locale={moneyLocale} emptyLabel={t("noData")} />
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900">{t("tickets")}</h2>
          <div className="mt-3">
            <CountStat label={t("ticketsSold")} value={data.ticketsQuantity} previous={data.previousTicketsQuantity} />
          </div>
          <div className="mt-4 border-t border-zinc-100 pt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{t("ticketRevenue")}</p>
            <div className="mt-1.5">
              <MoneyList items={data.ticketsRevenueByCurrency} locale={moneyLocale} emptyLabel={t("noData")} />
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900">{t("donations")}</h2>
          <div className="mt-3">
            <CountStat label={t("donations")} value={data.donationsCount} previous={data.previousDonationsCount} />
          </div>
          <div className="mt-4 border-t border-zinc-100 pt-4">
            <MoneyList items={data.donationsByCurrency} locale={moneyLocale} emptyLabel={t("noData")} />
          </div>
        </section>
      </div>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5">
        <h2 className="text-sm font-black uppercase tracking-wide text-zinc-900">{t("byOrganizer")}</h2>
        {topOrganizers.length === 0 ? (
          <p className="mt-3 text-sm text-zinc-500">{t("noData")}</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-160 border-collapse text-left">
              <thead>
                <tr className="border-b border-zinc-200 text-xs font-bold uppercase tracking-wide text-zinc-500">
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
                  <tr key={org.id} className="border-b border-zinc-100 align-top last:border-0">
                    <td className="max-w-56 truncate py-2.5 pr-4 text-sm font-bold text-zinc-950">
                      {org.id === NO_ORGANIZER_ID ? t("noOrganizer") : org.name}
                    </td>
                    <td className="py-2.5 pr-4">
                      <MoneyStack items={org.salesByCurrency} locale={moneyLocale} />
                    </td>
                    <td className="py-2.5 pr-4 text-sm font-semibold tabular-nums text-zinc-900">
                      {org.ordersCount.toLocaleString("en-US")}
                    </td>
                    <td className="py-2.5 pr-4 text-sm font-semibold tabular-nums text-zinc-900">
                      {org.bookingsCount.toLocaleString("en-US")}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="block text-sm font-semibold tabular-nums text-zinc-900">
                        {org.ticketsQuantity.toLocaleString("en-US")}
                      </span>
                      <MoneyStack items={org.ticketsRevenueByCurrency} locale={moneyLocale} />
                    </td>
                    <td className="py-2.5 pr-4">
                      <MoneyStack items={org.rentalRevenueByCurrency} locale={moneyLocale} />
                    </td>
                    <td className="py-2.5">
                      <span className="block text-sm font-semibold tabular-nums text-zinc-900">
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
  );
}
