import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { getLocale } from "next-intl/server";
import { assertCanManageFundraiser } from "@/lib/entity-authz";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { resolveDeviceOrSavedTimezone, DEVICE_TIMEZONE_COOKIE } from "@/lib/date-timezone";
import { parseAnalyticsPeriodDays } from "@/lib/analytics/business/shared";
import { loadFundraiserAnalyticsData } from "@/lib/analytics/fundraiser";
import { FundraiserAnalyticsClient } from "@/components/dashboard/analytics/FundraiserAnalyticsClient";

export default async function FundraiserAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = await params;
  const auth = await assertCanManageFundraiser(id);
  if (!auth.ok) return notFound();

  const sp = searchParams ? await searchParams : {};
  const periodDays = parseAnalyticsPeriodDays(
    typeof sp.days === "string" ? sp.days : undefined
  );

  const admin = createSupabaseAdmin();
  const { data: fundraiser } = await admin
    .from("fundraisers")
    .select("id, title, organizer_id")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (!fundraiser) return notFound();

  const cookieStore = await cookies();
  let siteTimezone: unknown = null;
  if (fundraiser.organizer_id) {
    const { data: siteRows } = await admin
      .from("tenant_websites")
      .select("metadata, created_at")
      .eq("tenant_id", fundraiser.organizer_id);
    const firstSite = [...(siteRows ?? [])].sort((a, b) =>
      String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
    )[0];
    const meta =
      firstSite?.metadata && typeof firstSite.metadata === "object"
        ? (firstSite.metadata as Record<string, unknown>)
        : {};
    siteTimezone = meta.timezone;
  }
  const timezone = resolveDeviceOrSavedTimezone(
    [siteTimezone],
    cookieStore.get(DEVICE_TIMEZONE_COOKIE)?.value
  );

  const locale = await getLocale();
  const data = await loadFundraiserAnalyticsData(admin, {
    fundraiserId: fundraiser.id,
    fundraiserTitle: fundraiser.title || "Untitled campaign",
    periodDays,
    timezone,
    locale,
  });

  return <FundraiserAnalyticsClient data={data} />;
}
