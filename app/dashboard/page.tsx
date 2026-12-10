import { redirect } from "next/navigation";
import { getDashboardContext, supabaseAdmin } from "@/lib/dashboard-context";
import { getMyThingsData } from "@/lib/my-things";
import { createSupabaseServer } from "@/lib/supabase-server";
import {
  PersonalHome,
  type PersonalHomeCurrencyTotal,
  type PersonalHomeOrganizerRow,
} from "@/components/dashboard/PersonalHome";

const ORG_TYPE_LABELS: Record<string, string> = {
  nonprofit: "Nonprofit",
  business: "Business",
  church: "Church",
  school: "School",
  creator: "Creator",
  community: "Community",
  government: "Government",
  restaurant: "Restaurant",
  sports_club: "Sports Club",
  other: "Organization",
};

export default async function DashboardPage() {
  const ctx = await getDashboardContext();
  if (!ctx) redirect("/login");

  const { user } = ctx;
  const supabase = await createSupabaseServer();

  const [{ data: profileRow }, myThings] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle(),
    getMyThingsData(ctx),
  ]);

  const { hasAny, accountData } = myThings;

  // Staff-only landing: a user with nothing of their own here (no organizer,
  // no business) but an active staff record goes straight to the staff area.
  if (!hasAny) {
    const { data: staffRows } = await supabase
      .from("staff_members")
      .select("business_id")
      .eq("auth_user_id", user.id)
      .eq("status", "active")
      .limit(1);
    const businessId = staffRows?.[0]?.business_id;
    if (businessId) redirect(`/dashboard/businesses/${businessId}/staff`);
  }

  const displayName =
    (profileRow?.full_name as string | undefined)?.trim() ||
    (user.user_metadata?.full_name as string | undefined)?.trim() ||
    (user.user_metadata?.display_name as string | undefined)?.trim() ||
    (user.user_metadata?.name as string | undefined)?.trim() ||
    user.email?.split("@")[0] ||
    "User";

  // Exact counts & per-currency donation totals (never sum across currencies)
  const [{ count: ticketCountRes }, { data: allDonationRows }] = await Promise.all([
    user.email
      ? supabaseAdmin
          .from("ticket_orders")
          .select("id", { count: "exact", head: true })
          .ilike("buyer_email", user.email)
          .eq("status", "valid")
      : Promise.resolve({ count: 0 }),
    supabaseAdmin
      .from("donations")
      .select("amount, currency")
      .eq("user_id", user.id)
      .in("status", ["succeeded", "completed"]),
  ]);

  const donationRows = allDonationRows ?? [];
  const donationCount = donationRows.length;
  const currencyMap = new Map<string, number>();
  for (const row of donationRows) {
    const cur = ((row as { currency?: string | null }).currency || "USD").toUpperCase();
    currencyMap.set(cur, (currencyMap.get(cur) ?? 0) + (Number((row as { amount?: number }).amount) || 0));
  }
  const donationsByCurrency: PersonalHomeCurrencyTotal[] = Array.from(currencyMap.entries()).map(
    ([currency, total]) => ({ currency, total })
  );

  // Pending requests per organizer (only from tables the organizer actually uses)
  const orgIds = (ctx.organizers ?? []).map((o) => o.id);
  const pendingByOrg = new Map<string, number>();
  if (orgIds.length > 0) {
    const [{ data: pendingOrders }, { data: pendingRes }, { data: pendingRentals }] =
      await Promise.all([
        supabaseAdmin
          .from("orders")
          .select("organizer_id")
          .in("organizer_id", orgIds)
          .eq("status", "pending"),
        supabaseAdmin
          .from("reservations")
          .select("organizer_id")
          .in("organizer_id", orgIds)
          .eq("status", "pending"),
        supabaseAdmin
          .from("rental_bookings")
          .select("organizer_id")
          .in("organizer_id", orgIds)
          .eq("status", "pending"),
      ]);

    for (const r of pendingOrders ?? []) {
      const oid = (r as { organizer_id?: string }).organizer_id;
      if (oid) pendingByOrg.set(oid, (pendingByOrg.get(oid) ?? 0) + 1);
    }
    for (const r of pendingRes ?? []) {
      const oid = (r as { organizer_id?: string }).organizer_id;
      if (oid) pendingByOrg.set(oid, (pendingByOrg.get(oid) ?? 0) + 1);
    }
    for (const r of pendingRentals ?? []) {
      const oid = (r as { organizer_id?: string }).organizer_id;
      if (oid) pendingByOrg.set(oid, (pendingByOrg.get(oid) ?? 0) + 1);
    }
  }

  const pendingRequestsTotal = Array.from(pendingByOrg.values()).reduce((s, n) => s + n, 0);

  // Build organizer rows (plus up to 3 stats when there is exactly 1 organizer)
  const organizersList: PersonalHomeOrganizerRow[] = (ctx.organizers ?? []).map((org) => ({
    id: org.id,
    name: org.name,
    typeLabel: ORG_TYPE_LABELS[org.org_type || ""] || "Organization",
    status: org.status || "active",
    href: `/dashboard/org/${org.id}/overview`,
  }));

  // Include personal businesses not attached to an organizer
  for (const ws of accountData.workspaces) {
    if (!organizersList.some((o) => o.id === ws.id)) {
      organizersList.push({
        id: ws.id,
        name: ws.name,
        typeLabel: ws.typeChip,
        status: "active",
        href: ws.href,
      });
    }
  }

  if (organizersList.length === 1 && (ctx.organizers?.length ?? 0) === 1) {
    const singleOrg = ctx.organizers[0];
    const [
      { count: orgEventsCount },
      { count: orgFundraisersCount },
      { count: orgServicesCount },
      { count: orgFleetCount },
    ] = await Promise.all([
      supabaseAdmin
        .from("events")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", singleOrg.id)
        .is("deleted_at", null),
      supabaseAdmin
        .from("fundraisers")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", singleOrg.id)
        .is("deleted_at", null),
      supabaseAdmin
        .from("services")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", singleOrg.id),
      supabaseAdmin
        .from("vehicles")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", singleOrg.id),
    ]);

    const stats: Array<{ label: string; value: string }> = [];
    const pending = pendingByOrg.get(singleOrg.id) ?? 0;
    if (pending > 0) {
      stats.push({ label: "Pending requests", value: String(pending) });
    }
    if ((orgFleetCount ?? 0) > 0) {
      stats.push({ label: "Fleet vehicles", value: String(orgFleetCount ?? 0) });
    }
    if ((orgServicesCount ?? 0) > 0) {
      stats.push({ label: "Services", value: String(orgServicesCount ?? 0) });
    }
    if ((orgEventsCount ?? 0) > 0 || stats.length < 3) {
      stats.push({ label: "Events", value: String(orgEventsCount ?? 0) });
    }
    if ((orgFundraisersCount ?? 0) > 0 && stats.length < 3) {
      stats.push({ label: "Campaigns", value: String(orgFundraisersCount ?? 0) });
    }
    organizersList[0].stats = stats.slice(0, 3);
  }

  const draftCount =
    accountData.events.filter((e) => e.status === "draft" || e.status === "pending").length +
    accountData.fundraisers.filter((f) => f.status === "draft").length +
    accountData.articles.filter((a) => a.status === "draft").length +
    accountData.products.filter((p) => p.status === "draft").length;

  return (
    <PersonalHome
      displayName={displayName}
      accountData={accountData}
      organizers={organizersList}
      hasOrganizers={organizersList.length > 0}
      pendingRequestsTotal={pendingRequestsTotal}
      eventCount={accountData.events.length}
      draftCount={draftCount}
      ticketCount={ticketCountRes ?? 0}
      donationCount={donationCount}
      donationsByCurrency={donationsByCurrency}
    />
  );
}
