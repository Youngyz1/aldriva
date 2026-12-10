import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { getLocale } from "next-intl/server";
import { assertCanManageFundraiser } from "@/lib/entity-authz";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { resolveBeneficiary } from "@/lib/beneficiary";
import { calculateFundraisingPercentage } from "@/lib/fundraising-progress";
import { resolveDeviceOrSavedTimezone, DEVICE_TIMEZONE_COOKIE } from "@/lib/date-timezone";
import {
  parseAnalyticsPeriodDays,
  getDateKeyInTimezone,
  getWeekdayFromDateKey,
} from "@/lib/analytics/business/shared";
import {
  inferStatus,
  computeHealthScore,
  computeProjectedFinishDate,
  buildRecommendedAction,
  getFundraiserDonationStats,
} from "@/lib/fundraiser-dashboard";
import { FundraiserOverviewClient } from "@/components/fundraisers/FundraiserOverviewClient";

export default async function FundraiserOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = await params;
  const sp = searchParams ? await searchParams : {};
  const periodDays = parseAnalyticsPeriodDays(
    typeof sp.days === "string" ? sp.days : undefined
  );
  const auth = await assertCanManageFundraiser(id);
  if (!auth.ok) return notFound();
  const admin = createSupabaseAdmin();

  let f: Record<string, unknown> | null = null;
  {
    const { data, error } = await admin
      .from("fundraisers")
      .select("id, title, slug, goal, organizer_id, organizer, status, created_at")
      .eq("id", id)
      .maybeSingle();
    if (error) {
      const { data: d2 } = await admin
        .from("fundraisers")
        .select("id, title, slug, status, created_at, organizer_id, organizer")
        .eq("id", id)
        .maybeSingle();
      if (!d2) return notFound();
      f = d2 as Record<string, unknown>;
    } else if (!data) {
      return notFound();
    } else {
      f = data as Record<string, unknown>;
    }
  }
  if (!f) return notFound();

  let beneficiaryRaw: unknown = null;
  try {
    const { data: opt } = await admin
      .from("fundraisers")
      .select("beneficiary")
      .eq("id", id)
      .maybeSingle();
    beneficiaryRaw = (opt as Record<string, unknown>)?.beneficiary ?? null;
  } catch {}

  const title = String(f.title ?? "Untitled Campaign");
  const slug = String(f.slug ?? id);
  const statusRaw = String(f.status ?? "published");
  const goal = Number(
    (f as { goal?: unknown }).goal ??
      (f as { goal_amount?: unknown }).goal_amount ??
      (f as { goalAmount?: unknown }).goalAmount ??
      0
  );
  const createdAt = String(f.created_at ?? new Date().toISOString());
  const organizerId = (f.organizer_id as string | null) ?? null;
  const organizerName = (f.organizer as string | null) ?? null;

  let orgName: string | null = organizerName;
  if (organizerId) {
    const { data: org } = await admin
      .from("organizers")
      .select("name")
      .eq("id", organizerId)
      .maybeSingle();
    if (org?.name) orgName = org.name;
  }
  const beneficiary = resolveBeneficiary(beneficiaryRaw, orgName);

  const stats = await getFundraiserDonationStats(admin, id);

  // Period chart series in the campaign timezone (organizer's saved site
  // zone, else the viewer's device zone): daily for Today/7d, totals by
  // weekday for 30/90 days. Primary currency only, like the shared stats.
  const cookieStore = await cookies();
  let savedTimezone: unknown = null;
  if (organizerId) {
    const { data: siteRows } = await admin
      .from("tenant_websites")
      .select("metadata, created_at")
      .eq("tenant_id", organizerId);
    const firstSite = [...(siteRows ?? [])].sort((a, b) =>
      String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
    )[0];
    const meta =
      firstSite?.metadata && typeof firstSite.metadata === "object"
        ? (firstSite.metadata as Record<string, unknown>)
        : {};
    savedTimezone = meta.timezone;
  }
  const timezone = resolveDeviceOrSavedTimezone(
    [savedTimezone],
    cookieStore.get(DEVICE_TIMEZONE_COOKIE)?.value
  );
  const locale = await getLocale();
  const periodSeries = (() => {
    const todayKey = getDateKeyInTimezone(new Date(), timezone);
    const [ty, tm, td] = todayKey.split("-").map(Number);
    const baseMs = Date.UTC(ty, tm - 1, td);
    const dailyKeys = Array.from({ length: periodDays }, (_, i) =>
      new Date(baseMs - (periodDays - 1 - i) * 86_400_000).toISOString().slice(0, 10)
    );
    const perDay = new Map<string, { dayAmount: number; count: number }>(
      dailyKeys.map((k) => [k, { dayAmount: 0, count: 0 }])
    );
    for (const row of stats.rows) {
      if ((row.currency || "USD").toUpperCase() !== stats.primaryCurrency) continue;
      if (!row.created_at) continue;
      const cell = perDay.get(getDateKeyInTimezone(row.created_at, timezone));
      if (!cell) continue;
      cell.dayAmount += Number(row.amount ?? 0);
      cell.count += 1;
    }
    if (periodDays >= 30) {
      const sinceMonday = (getWeekdayFromDateKey(todayKey) ?? 0) + 6;
      const mondayIdx = sinceMonday % 7;
      const mondayMs = baseMs - mondayIdx * 86_400_000;
      const totals = Array.from({ length: 7 }, () => ({ dayAmount: 0, count: 0 }));
      for (const [key, cell] of perDay) {
        const dow = getWeekdayFromDateKey(key);
        if (dow === null) continue;
        const idx = (dow + 6) % 7;
        totals[idx].dayAmount += cell.dayAmount;
        totals[idx].count += cell.count;
      }
      let running = 0;
      return totals.map((cell, i) => {
        running += cell.dayAmount;
        return {
          date: new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
            new Date(mondayMs + i * 86_400_000)
          ),
          amount: running,
          dayAmount: cell.dayAmount,
          count: cell.count,
        };
      });
    }
    let running = 0;
    return dailyKeys.map((key) => {
      const cell = perDay.get(key) ?? { dayAmount: 0, count: 0 };
      running += cell.dayAmount;
      return {
        date: new Intl.DateTimeFormat(locale, {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${key}T12:00:00.000Z`)),
        amount: running,
        dayAmount: cell.dayAmount,
        count: cell.count,
      };
    });
  })();
  const multiCurrency = stats.totalsPerCurrency.length > 1;
  const cfaQualifier =
    multiCurrency &&
    stats.totalsPerCurrency.some((t) => t.currency === "XOF") &&
    stats.totalsPerCurrency.some((t) => t.currency === "XAF");

  const statsRaised = stats.totalsPerCurrency[0]?.total ?? 0;
  const daysElapsed = Math.max(
    1,
    Math.floor((Date.now() - new Date(createdAt).getTime()) / 86_400_000)
  );
  const avgDaily = Math.round((statsRaised / daysElapsed) * 100) / 100;
  const daysRemaining = 30;
  const dailyPaceRequired =
    goal > 0 && daysRemaining > 0
      ? Math.max(0, Math.round(((goal - statsRaised) / daysRemaining) * 100) / 100)
      : null;
  const pct = calculateFundraisingPercentage(statsRaised, goal);
  const status =
    statusRaw === "paused" ? ("paused" as const) : inferStatus(statsRaised, goal, null);
  const healthScore = computeHealthScore(status, dailyPaceRequired ?? undefined, avgDaily);
  const projectedFinishDate = computeProjectedFinishDate(statsRaised, goal, avgDaily);
  const recommended = buildRecommendedAction(status);

  const actionHref =
    recommended.type === "post_update"
      ? `/dashboard/fundraisers/${id}/updates`
      : recommended.type === "thank_donors"
      ? `/dashboard/fundraisers/${id}/donors`
      : `/fundraisers/${slug}`;

  const recentDonations = stats.rows.slice(0, 6).map((d) => ({
    id: d.id,
    donorName: d.donor_name ?? "Anonymous",
    amount: Number(d.amount ?? 0),
    currency: (d.currency || stats.primaryCurrency || "USD").toUpperCase(),
    createdAt: d.created_at ?? null,
  }));

  return (
    <FundraiserOverviewClient
      fundraiserId={id}
      title={title}
      slug={slug}
      status={status}
      healthScore={healthScore}
      goal={goal}
      pctFunded={pct}
      daysLeft={daysRemaining}
      totalsPerCurrency={stats.totalsPerCurrency}
      primaryCurrency={stats.primaryCurrency}
      cfaQualifier={cfaQualifier}
      donationCount={stats.donationCount}
      todayCount={stats.todayCount}
      donorCount={stats.donorCount}
      averageDonation={stats.averageDonation}
      recommended={{
        label: recommended.label,
        reason: recommended.reason,
        urgency: recommended.urgency,
        href: actionHref,
      }}
      dailySeries={periodSeries}
      periodDays={periodDays}
      avgDailyPace={avgDaily}
      dailyPaceRequired={dailyPaceRequired}
      projectedFinishIso={projectedFinishDate ? new Date(projectedFinishDate).toISOString() : null}
      recentDonations={recentDonations}
      beneficiary={beneficiary}
    />
  );
}
