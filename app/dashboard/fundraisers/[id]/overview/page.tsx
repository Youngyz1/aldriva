import { notFound } from "next/navigation";
import { assertCanManageFundraiser } from "@/lib/entity-authz";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { resolveBeneficiary } from "@/lib/beneficiary";
import { calculateFundraisingPercentage } from "@/lib/fundraising-progress";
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
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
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
      dailySeries={stats.dailySeries}
      avgDailyPace={avgDaily}
      dailyPaceRequired={dailyPaceRequired}
      projectedFinishIso={projectedFinishDate ? new Date(projectedFinishDate).toISOString() : null}
      recentDonations={recentDonations}
      beneficiary={beneficiary}
    />
  );
}
