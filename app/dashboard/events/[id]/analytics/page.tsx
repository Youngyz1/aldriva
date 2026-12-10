import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { assertCanManageEvent } from "@/lib/entity-authz";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isInvitationEvent } from "@/lib/invitation-events";
import { DEFAULT_SITE_TIMEZONE, resolveSiteTimezone } from "@/lib/date-timezone";
import { parseAnalyticsPeriodDays } from "@/lib/analytics/business/shared";
import { loadEventAnalyticsData } from "@/lib/analytics/event";
import { EventAnalyticsClient } from "@/components/dashboard/analytics/EventAnalyticsClient";

export default async function EventAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = await params;
  // assertCanManageEvent denies ticket_scanner staff
  const auth = await assertCanManageEvent(id);
  if (!auth.ok) return notFound();

  const sp = searchParams ? await searchParams : {};
  const periodDays = parseAnalyticsPeriodDays(
    typeof sp.days === "string" ? sp.days : undefined
  );

  const admin = createSupabaseAdmin();
  const { data: event } = await admin
    .from("events")
    .select("id, title, kind, organizer_id")
    .eq("id", id)
    .maybeSingle();
  if (!event) return notFound();

  let timezone = DEFAULT_SITE_TIMEZONE;
  if (event.organizer_id) {
    const { data: siteRows } = await admin
      .from("tenant_websites")
      .select("metadata, created_at")
      .eq("tenant_id", event.organizer_id);
    const firstSite = [...(siteRows ?? [])].sort((a, b) =>
      String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
    )[0];
    const meta =
      firstSite?.metadata && typeof firstSite.metadata === "object"
        ? (firstSite.metadata as Record<string, unknown>)
        : {};
    timezone = resolveSiteTimezone(meta.timezone, DEFAULT_SITE_TIMEZONE);
  }

  const locale = await getLocale();
  const data = await loadEventAnalyticsData(admin, {
    eventId: event.id,
    eventTitle: event.title || "Untitled event",
    isInvitation: isInvitationEvent(event as { kind?: string | null }),
    periodDays,
    timezone,
    locale,
  });

  return <EventAnalyticsClient data={data} />;
}
