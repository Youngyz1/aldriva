import { Suspense } from "react";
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

function EventAnalyticsSkeleton() {
  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-5 space-y-6 animate-pulse">
      <div className="h-10 w-64 rounded-xl bg-zinc-200 dark:bg-zinc-800" />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-32 rounded-[22px] bg-zinc-200 dark:bg-zinc-800" />
        ))}
      </div>
    </div>
  );
}

export default function EventAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  return (
    <Suspense fallback={<EventAnalyticsSkeleton />}>
      <EventAnalyticsContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function EventAnalyticsContent({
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
