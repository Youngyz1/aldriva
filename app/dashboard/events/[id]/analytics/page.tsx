import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { getLocale } from "next-intl/server";
import { assertCanManageEvent } from "@/lib/entity-authz";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isInvitationEvent } from "@/lib/invitation-events";
import { resolveDeviceOrSavedTimezone, DEVICE_TIMEZONE_COOKIE } from "@/lib/date-timezone";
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

  const cookieStore = await cookies();
  let siteTimezone: unknown = null;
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
    siteTimezone = meta.timezone;
  }
  const timezone = resolveDeviceOrSavedTimezone(
    [siteTimezone],
    cookieStore.get(DEVICE_TIMEZONE_COOKIE)?.value
  );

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
