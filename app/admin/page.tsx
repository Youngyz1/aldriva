import { Suspense } from "react";
import { cookies } from "next/headers";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { IconBuilding, IconUsers } from "@tabler/icons-react";
import { requireAdmin } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { DEVICE_TIMEZONE_COOKIE, resolveDeviceOrSavedTimezone } from "@/lib/date-timezone";
import { loadAdminAnalytics } from "@/lib/admin/analytics-data";
import {
  getAttentionQueue,
  getRecentSubmissions,
  getTopLists,
  timeAgo,
} from "@/components/admin/overview/data";
import {
  NotificationBar,
  type NotificationBarItem,
} from "@/components/dashboard/overview/NotificationBar";
import { OverviewTile } from "@/components/dashboard/overview/OverviewTile";
import {
  OVERVIEW_TILE_COUNT_CLASS,
  overviewTileMutedClass,
} from "@/components/dashboard/overview/overview-tile-styles";
import { computeDeltaPercent } from "@/lib/analytics/business/shared";

function AdminOverviewSkeleton() {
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

export default function AdminOverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<AdminOverviewSkeleton />}>
      <AdminOverviewContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AdminOverviewContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin();

  const [t, tp, locale, sp, cookieStore] = await Promise.all([
    getTranslations("AdminOverview"),
    getTranslations("EntityAnalytics"),
    getLocale(),
    searchParams,
    cookies(),
  ]);

  const timezone = resolveDeviceOrSavedTimezone(
    [],
    cookieStore.get(DEVICE_TIMEZONE_COOKIE)?.value
  );

  const admin = createSupabaseAdmin();
  const [
    analytics,
    attentionQueue,
    topLists,
    recentSubmissions,
    usersTotalRes,
    orgsTotalRes,
    bizTotalRes,
    eventsTotalRes,
    fundsTotalRes,
    productsTotalRes,
  ] = await Promise.all([
    loadAdminAnalytics(sp.days, timezone),
    getAttentionQueue(),
    getTopLists(),
    getRecentSubmissions(10),
    admin.from("profiles").select("id", { count: "exact", head: true }),
    admin.from("organizers").select("id", { count: "exact", head: true }),
    admin.from("businesses").select("id", { count: "exact", head: true }),
    admin.from("events").select("id", { count: "exact", head: true }),
    admin.from("fundraisers").select("id", { count: "exact", head: true }).is("deleted_at", null),
    admin.from("products").select("id", { count: "exact", head: true }),
  ]);

  const attentionNonZero = attentionQueue.filter((item) => item.count > 0);
  const waitingTotal = attentionNonZero.reduce((sum, item) => sum + item.count, 0);

  const attentionBarItems: NotificationBarItem[] = attentionNonZero.map((item) => ({
    id: `admin-${item.id}`,
    title: t(`attention.${item.id}` as Parameters<typeof t>[0], { count: item.count }),
    href: item.href,
    iconKind: item.id === "businesses" ? "approval_rejected" : "approval_pending",
  }));

  const periodOptions = [
    { days: 1, label: tp("periodToday") },
    { days: 7, label: tp("period7d") },
    { days: 30, label: tp("period30d") },
    { days: 90, label: tp("period90d") },
  ] as const;

  const newUsersDelta = computeDeltaPercent(
    analytics.newUsersCount,
    analytics.previousNewUsersCount
  );
  const newOrgsDelta = computeDeltaPercent(
    analytics.newOrganizersCount,
    analytics.previousNewOrganizersCount
  );

  const maxGrowth = Math.max(
    0,
    ...analytics.platformSeries.map((pt) => pt.users + pt.organizers)
  );
  const hasGrowth = analytics.platformSeries.some(
    (pt) => pt.users > 0 || pt.organizers > 0
  );

  const entityCards = [
    {
      key: "users",
      label: t("entities.users"),
      total: usersTotalRes.count ?? 0,
      newCount: analytics.newUsersCount,
      href: "/admin/users",
    },
    {
      key: "organizers",
      label: t("entities.organizers"),
      total: orgsTotalRes.count ?? 0,
      newCount: analytics.newOrganizersCount,
      href: "/admin/organizers",
    },
    {
      key: "businesses",
      label: t("entities.businesses"),
      total: bizTotalRes.count ?? 0,
      newCount: analytics.newBusinessesCount,
      href: "/admin/businesses",
    },
    {
      key: "events",
      label: t("entities.events"),
      total: eventsTotalRes.count ?? 0,
      newCount: analytics.newEventsCount,
      href: "/admin/events",
    },
    {
      key: "fundraisers",
      label: t("entities.fundraisers"),
      total: fundsTotalRes.count ?? 0,
      newCount: analytics.newFundraisersCount,
      href: "/admin/fundraisers",
    },
    {
      key: "products",
      label: t("entities.products"),
      total: productsTotalRes.count ?? 0,
      newCount: analytics.newProductsCount,
      href: "/admin/products",
    },
  ].filter((c) => c.total > 0);

  const numLocale = locale === "fr" ? "fr-FR" : "en-US";

  return (
    <div className="w-full space-y-6">
      {/* 1. Notification bar replacing Needs attention */}
      {attentionBarItems.length > 0 && (
        <NotificationBar items={attentionBarItems} storageKey="admin-overview" />
      )}

      {/* 2. Header & Period switch (Today, 7, 30, 90 days) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            {t("eyebrow")}
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-100">
            {t("title")}
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {t("subtitle")}
          </p>
        </div>

        <div className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white p-1 dark:border-zinc-800 dark:bg-zinc-950">
          {periodOptions.map((opt) => (
            <Link
              key={opt.days}
              href={`?days=${opt.days}`}
              aria-current={analytics.periodDays === opt.days ? "true" : undefined}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition sm:text-sm ${
                analytics.periodDays === opt.days
                  ? "bg-[#ea580c] text-white"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-900"
              }`}
            >
              {opt.label}
            </Link>
          ))}
        </div>
      </div>

      {/* 3. Four tiles */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OverviewTile label={t("waitingReview")} tone="orange" index={0}>
          <div className="space-y-1.5">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>{waitingTotal}</p>
            {attentionNonZero.length === 0 ? (
              <p className={`text-xs ${overviewTileMutedClass("orange")}`}>
                {t("allCaughtUp")}
              </p>
            ) : (
              <p className={`text-xs leading-snug ${overviewTileMutedClass("orange")}`}>
                {attentionNonZero
                  .slice(0, 3)
                  .map((a) =>
                    t(`attentionShort.${a.id}` as Parameters<typeof t>[0], {
                      count: a.count,
                    })
                  )
                  .join(" · ")}
              </p>
            )}
          </div>
        </OverviewTile>

        <OverviewTile label={t("newUsers")} tone="neutral" index={1}>
          <div className="space-y-1">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>
              {analytics.newUsersCount.toLocaleString(numLocale)}
            </p>
            {newUsersDelta !== null && analytics.newUsersCount > 0 ? (
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 tabular-nums">
                {newUsersDelta > 0 ? "+" : ""}
                {newUsersDelta}% {tp("vsPrevious")}
              </p>
            ) : null}
          </div>
        </OverviewTile>

        <OverviewTile label={t("newOrganizers")} tone="neutral" index={2}>
          <div className="space-y-1">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>
              {analytics.newOrganizersCount.toLocaleString(numLocale)}
            </p>
            {newOrgsDelta !== null && analytics.newOrganizersCount > 0 ? (
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 tabular-nums">
                {newOrgsDelta > 0 ? "+" : ""}
                {newOrgsDelta}% {tp("vsPrevious")}
              </p>
            ) : null}
          </div>
        </OverviewTile>

        <OverviewTile label={t("activeOrganizers")} tone="dark" index={3}>
          <div className="space-y-1">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>
              {analytics.activeOrganizersCount.toLocaleString(numLocale)}
            </p>
            <p className={`text-xs ${overviewTileMutedClass("dark")}`}>
              {t("activeOrganizersHint")}
            </p>
          </div>
        </OverviewTile>
      </div>

      {/* 4. Chart of new users & organizers over time + Newest organizers beside it */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="lg:col-span-2 rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <IconUsers className="h-5 w-5 text-[#ea580c]" />
              <div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  {t("growthChartTitle")}
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t("growthChartSubtitle")}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs text-zinc-600 dark:text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ea580c]" />
                {t("usersLegend")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-zinc-900 dark:bg-zinc-200" />
                {t("organizersLegend")}
              </span>
            </div>
          </div>

          {!hasGrowth ? (
            <div className="h-40 flex items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">
              {tp("noDataYet")}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="h-44 flex items-end gap-1 sm:gap-1.5 pt-4">
                {analytics.platformSeries.map((pt) => {
                  const total = pt.users + pt.organizers;
                  const usersPct =
                    maxGrowth > 0 ? Math.round((pt.users / maxGrowth) * 100) : 0;
                  const orgPct =
                    maxGrowth > 0 ? Math.round((pt.organizers / maxGrowth) * 100) : 0;
                  return (
                    <div
                      key={pt.dateKey}
                      title={`${pt.label}: ${pt.users} ${t("usersLegend")}, ${pt.organizers} ${t("organizersLegend")}`}
                      className="flex-1 h-full flex flex-col justify-end items-center gap-0.5 min-w-0"
                    >
                      {total === 0 ? (
                        <div className="w-full h-[2%] rounded-t-md bg-zinc-100 dark:bg-zinc-800/70" />
                      ) : (
                        <>
                          {pt.organizers > 0 && (
                            <div
                              style={{ height: `${Math.max(4, orgPct)}%` }}
                              className="w-full rounded-t-md bg-zinc-900 dark:bg-zinc-200"
                            />
                          )}
                          {pt.users > 0 && (
                            <div
                              style={{ height: `${Math.max(4, usersPct)}%` }}
                              className="w-full rounded-t-md bg-[#ea580c]"
                            />
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                <span>{analytics.platformSeries[0]?.label ?? ""}</span>
                {analytics.platformSeries.length > 2 ? (
                  <span>
                    {analytics.platformSeries[Math.floor(analytics.platformSeries.length / 2)]?.label ?? ""}
                  </span>
                ) : null}
                <span>
                  {analytics.platformSeries[analytics.platformSeries.length - 1]?.label ?? ""}
                </span>
              </div>
            </div>
          )}
        </section>

        <section className="rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950 space-y-4">
          <div className="flex items-center gap-2">
            <IconBuilding className="h-4 w-4 text-[#ea580c]" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {t("newestOrganizers")}
            </h2>
          </div>
          {topLists.organizers.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {t("noOrganizersYet")}
            </p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {topLists.organizers.map((org) => (
                <li key={org.id} className="py-2.5 first:pt-0 last:pb-0">
                  <Link
                    href="/admin/organizers"
                    className="flex items-baseline justify-between gap-3 hover:opacity-80"
                  >
                    <span className="min-w-0 truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {org.name}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                      {timeAgo(org.createdAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* 5. Small cards: Users, Organizers, Businesses, Events, Fundraisers, Products (hide zero total) */}
      {entityCards.length > 0 && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
          {entityCards.map((card) => (
            <Link
              key={card.key}
              href={card.href}
              className="rounded-[22px] border border-zinc-200/80 bg-white p-4 transition hover:border-[#ea580c]/60 dark:border-zinc-800 dark:bg-zinc-950"
            >
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                {card.label}
              </p>
              <p className="mt-1.5 text-2xl font-bold tabular-nums text-zinc-950 dark:text-zinc-100">
                {card.total.toLocaleString(numLocale)}
              </p>
              {card.newCount !== null ? (
                <p className="mt-1 text-xs font-medium text-zinc-600 dark:text-zinc-400 tabular-nums">
                  {t("newInPeriod", { count: card.newCount })}
                </p>
              ) : (
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {t("totalLabel")}
                </p>
              )}
            </Link>
          ))}
        </div>
      )}

      {/* 6. Recent submissions, full width */}
      <section className="rounded-[22px] border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950 space-y-4">
        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
          {t("recentSubmissions")}
        </h2>
        {recentSubmissions.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {t("noRecentSubmissions")}
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {recentSubmissions.map((item) => (
              <li key={`${item.kind}:${item.id}`} className="py-2.5 first:pt-0 last:pb-0">
                <Link
                  href={item.href}
                  className="flex flex-wrap items-center justify-between gap-3 hover:opacity-80"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300">
                      {item.kind}
                    </span>
                    <span className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {item.label}
                    </span>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                    {timeAgo(item.createdAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
