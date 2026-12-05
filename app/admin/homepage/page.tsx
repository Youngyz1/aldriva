/**
 * app/admin/homepage/page.tsx
 * Admin tool for managing landing page components via Homepage CMS.
 */

import { createSupabaseServer } from "@/lib/supabase-server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/auth";
import {
  HOMEPAGE_SETTING_KEYS,
  getHomepageSettings,
} from "@/lib/homepage-hero";
import type {
  HomepageCmsCategory,
  HomepageCmsItem,
  HomepageSponsor,
  HomepageTestimonial,
} from "@/types/homepage-cms";
import HomepageCmsTabs from "./HomepageCmsTabs";
import type { HomepageHeroCard } from "@/lib/homepage-hero-cards";
import type { HomepageHeroRequest } from "@/lib/homepage-hero-requests";

export const metadata = {
  title: "Homepage CMS | Admin",
};

export default async function AdminHomepagePage() {
  // Explicit gate (F-10): do not rely solely on the layout header shortcut.
  await requireAdmin();
  const supabase = await createSupabaseServer();
  let migrationMissing = false;

  // 1. Fetch platform settings
  let settingsRows: { key: string; value: string | null }[] = [];
  try {
    const { data } = await supabase
      .from("platform_settings")
      .select("key, value")
      .in("key", HOMEPAGE_SETTING_KEYS);
    settingsRows = data ?? [];
  } catch (err) {
    console.error("Failed to load settings:", err);
  }

  // 2. Fetch featured events (safe query, handle missing position column)
  let featuredEvents: HomepageCmsItem[] = [];
  try {
    const { data, error } = await supabase
      .from("events")
      .select("id, title, slug, is_homepage_featured, homepage_position, event_date, city")
      .eq("is_homepage_featured", true)
      .order("homepage_position", { ascending: true });

    if (error) {
      if (error.message.includes("homepage_position") || error.message.includes("is_homepage_featured")) {
        migrationMissing = true;
        featuredEvents = [];
      } else {
        throw error;
      }
    } else {
      featuredEvents = (data ?? []) as HomepageCmsItem[];
    }
  } catch (err) {
    console.error("Failed to load featured events:", err);
  }

  // 3. Fetch featured fundraisers (safe query)
  let featuredFundraisers: HomepageCmsItem[] = [];
  try {
    const { data, error } = await supabase
      .from("fundraisers")
      .select("id, title, slug, is_homepage_featured, homepage_position, goal, raised")
      .eq("is_homepage_featured", true)
      .order("homepage_position", { ascending: true });

    if (error) {
      if (error.message.includes("homepage_position") || error.message.includes("is_homepage_featured")) {
        migrationMissing = true;
        featuredFundraisers = [];
      } else {
        throw error;
      }
    } else {
      featuredFundraisers = (data ?? []) as HomepageCmsItem[];
    }
  } catch (err) {
    console.error("Failed to load featured fundraisers:", err);
  }

  // 4. Fetch homepage categories (gracefully handle table missing)
  let categories: HomepageCmsCategory[] = [];
  try {
    const { data, error } = await supabase
      .from("homepage_categories")
      .select("*")
      .order("position", { ascending: true });

    if (error) {
      migrationMissing = true;
    } else {
      categories = (data ?? []) as HomepageCmsCategory[];
    }
  } catch (err) {
    migrationMissing = true;
    console.error("Failed to load homepage categories:", err);
  }

  // 5. Fetch testimonials
  let testimonials: HomepageTestimonial[] = [];
  try {
    const { data, error } = await supabase
      .from("homepage_testimonials")
      .select("*")
      .order("position", { ascending: true });

    if (error) {
      migrationMissing = true;
    } else {
      testimonials = (data ?? []) as HomepageTestimonial[];
    }
  } catch (err) {
    migrationMissing = true;
    console.error("Failed to load homepage testimonials:", err);
  }

  // 6. Fetch sponsors
  let sponsors: HomepageSponsor[] = [];
  try {
    const { data, error } = await supabase
      .from("homepage_sponsors")
      .select("*")
      .order("position", { ascending: true });

    if (error) {
      migrationMissing = true;
    } else {
      sponsors = (data ?? []) as HomepageSponsor[];
    }
  } catch (err) {
    migrationMissing = true;
    console.error("Failed to load homepage sponsors:", err);
  }

  // 7. New admin-managed hero ring. The table remains unavailable until the owner applies reviewed migration 297.
  let heroCards: HomepageHeroCard[] = [];
  let heroCardsAvailable = false;
  try {
    const { data, error } = await (supabase as any)
      .from("homepage_hero_cards")
      .select("*")
      .order("slot", { ascending: true });
    if (!error) {
      heroCards = (data ?? []) as HomepageHeroCard[];
      heroCardsAvailable = true;
    }
  } catch (err) {
    console.error("Failed to load homepage hero cards:", err);
  }

  // Promotion requests are read only after the page's explicit admin gate.
  let heroRequests: HomepageHeroRequest[] = [];
  let openHeroSlots: number[] = [];
  let pendingHeroRequestCount = 0;
  let heroSlotsUnavailable = false;
  try {
    const admin = createSupabaseAdmin();
    const [{ data: rows, error: requestsError }, { count }, { data: occupiedRows, error: slotsError }] = await Promise.all([
      (admin as any)
        .from("homepage_hero_requests")
        .select("id, user_id, link_url, status, slot, admin_note, created_at, decided_at, decided_by")
        .order("created_at", { ascending: false })
        .limit(100),
      (admin as any)
        .from("homepage_hero_requests")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      admin.from("homepage_hero_cards").select("slot").limit(30),
    ]);
    pendingHeroRequestCount = count ?? (rows ?? []).filter((row: { status?: string }) => row.status === "pending").length;
    if (!slotsError) {
      const occupied = new Set((occupiedRows ?? []).map((row) => Number(row.slot)));
      openHeroSlots = Array.from({ length: 30 }, (_, index) => index + 1).filter((slot) => !occupied.has(slot));
    } else {
      heroSlotsUnavailable = true;
    }
    if (!requestsError && rows?.length) {
      const requestRows = rows as Array<Record<string, any>>;
      const userIds = [...new Set(requestRows.map((row) => row.user_id).filter((id): id is string => typeof id === "string"))];
      const names = new Map<string, string>();
      if (userIds.length) {
        const { data: profiles } = await admin.from("profiles").select("id, display_name").in("id", userIds);
        for (const profile of profiles ?? []) {
          if (profile.display_name) names.set(profile.id, profile.display_name);
        }
      }
      heroRequests = requestRows.map((row) => ({
        ...row,
        user_name: names.get(row.user_id) ?? `User ${String(row.user_id).slice(0, 8)}`,
      })) as HomepageHeroRequest[];
    }
  } catch {
    heroRequests = [];
    openHeroSlots = [];
    pendingHeroRequestCount = 0;
    heroSlotsUnavailable = true;
  }

  return (
    <div className="pb-16">
      <HomepageCmsTabs
        initialSettings={getHomepageSettings(settingsRows)}
        initialEvents={featuredEvents}
        initialFundraisers={featuredFundraisers}
        initialCategories={categories}
        initialTestimonials={testimonials}
        initialSponsors={sponsors}
        initialHeroCards={heroCards}
        initialHeroRequests={heroRequests}
        initialOpenHeroSlots={openHeroSlots}
        initialPendingHeroRequestCount={pendingHeroRequestCount}
        initialHeroSlotsUnavailable={heroSlotsUnavailable}
        heroCardsAvailable={heroCardsAvailable}
        migrationMissing={migrationMissing}
      />
    </div>
  );
}
