import type { SupabaseClient } from "@supabase/supabase-js";
import type { DashboardContext } from "@/lib/dashboard-context";
import { isOrganizerDashboardBusiness } from "@/lib/organizer-dashboard-classifier";

export interface PersonalAnalyticsEntityCard {
  id: string;
  kind: "business" | "event" | "fundraiser";
  title: string;
  subtitle: string | null;
  status: string | null;
  analyticsHref: string;
}

export async function loadPersonalAnalyticsEntities(
  admin: SupabaseClient,
  ctx: DashboardContext
): Promise<PersonalAnalyticsEntityCard[]> {
  const { user, organizers } = ctx;
  const orgIds = (organizers ?? []).map((o) => o.id);

  const [businessesRes, eventsRes, fundraisersRes] = await Promise.all([
    orgIds.length > 0
      ? admin
          .from("businesses")
          .select("id, organizer_id, name, category, business_type, status")
          .in("organizer_id", orgIds)
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    orgIds.length > 0
      ? admin
          .from("events")
          .select("id, title, city, event_date, status, kind")
          .or(`user_id.eq.${user.id},organizer_id.in.(${orgIds.join(",")})`)
          .order("created_at", { ascending: false })
      : admin
          .from("events")
          .select("id, title, city, event_date, status, kind")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false }),
    orgIds.length > 0
      ? admin
          .from("fundraisers")
          .select("id, title, status")
          .is("deleted_at", null)
          .or(`user_id.eq.${user.id},organizer_id.in.(${orgIds.join(",")})`)
          .order("created_at", { ascending: false })
      : admin
          .from("fundraisers")
          .select("id, title, status")
          .is("deleted_at", null)
          .eq("user_id", user.id)
          .order("created_at", { ascending: false }),
  ]);

  const cards: PersonalAnalyticsEntityCard[] = [];

  for (const b of businessesRes.data ?? []) {
    const row = b as {
      id: string;
      organizer_id: string;
      name: string | null;
      category: string | null;
      business_type: string | null;
      status: string | null;
    };
    if (!isOrganizerDashboardBusiness(row)) continue;
    cards.push({
      id: row.id,
      kind: "business",
      title: row.name || "Business",
      subtitle: row.business_type || row.category || null,
      status: row.status ?? null,
      analyticsHref: `/dashboard/org/${row.organizer_id}/analytics?business=${encodeURIComponent(row.id)}`,
    });
  }

  for (const e of eventsRes.data ?? []) {
    const row = e as {
      id: string;
      title: string | null;
      city: string | null;
      event_date: string | null;
      status: string | null;
    };
    const datePart = row.event_date ? String(row.event_date).slice(0, 10) : null;
    const sub = [row.city, datePart].filter(Boolean).join(" · ") || null;
    cards.push({
      id: row.id,
      kind: "event",
      title: row.title || "Untitled event",
      subtitle: sub,
      status: row.status ?? null,
      analyticsHref: `/dashboard/events/${row.id}/analytics`,
    });
  }

  for (const f of fundraisersRes.data ?? []) {
    const row = f as { id: string; title: string | null; status: string | null };
    cards.push({
      id: row.id,
      kind: "fundraiser",
      title: row.title || "Untitled campaign",
      subtitle: null,
      status: row.status ?? null,
      analyticsHref: `/dashboard/fundraisers/${row.id}/analytics`,
    });
  }

  return cards;
}
