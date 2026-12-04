import "server-only";

import { unstable_cache } from "next/cache";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isHomepageHeroCardEligible, type HeroCardLiveRecord } from "@/lib/homepage-hero-card-eligibility.mjs";
export { isHomepageHeroCardEligible } from "@/lib/homepage-hero-card-eligibility.mjs";

export type HeroCardKind = "media" | "event" | "fundraiser" | "business";

export type HomepageHeroCard = {
  id: string;
  slot: number;
  kind: HeroCardKind;
  record_id: string | null;
  title_en: string;
  title_fr: string;
  alt_text_en: string;
  alt_text_fr: string;
  poster_url: string;
  video_url: string | null;
  link_url: string;
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
};

async function loadHomepageHeroCards(): Promise<HomepageHeroCard[]> {
  try {
    const admin = createSupabaseAdmin();
    const now = new Date();
    const nowIso = now.toISOString();
    const { data, error } = await admin
      .from("homepage_hero_cards")
      .select("id, slot, kind, record_id, title_en, title_fr, alt_text_en, alt_text_fr, poster_url, video_url, link_url, is_active, starts_at, ends_at")
      .eq("is_active", true)
      .or(`starts_at.is.null,starts_at.lte.${nowIso}`)
      .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
      .order("slot", { ascending: true });
    if (error || !data?.length) return [];

    const scheduled = (data as HomepageHeroCard[]).filter((card) =>
      card.is_active
      && (!card.starts_at || new Date(card.starts_at).getTime() <= now.getTime())
      && (!card.ends_at || new Date(card.ends_at).getTime() > now.getTime())
    );
    const checked = await Promise.all(scheduled.map(async (card) => {
      if (card.kind === "media" || !card.record_id) return card.kind === "media" ? card : null;
      let record: HeroCardLiveRecord = null;
      try {
        if (card.kind === "event") {
          const { data: row } = await admin.from("events")
            .select("status, visibility, deleted_at, event_date")
            .eq("id", card.record_id).eq("visibility", "public").eq("status", "approved")
            .is("deleted_at", null).gte("event_date", now.toISOString()).maybeSingle();
          record = row;
        } else if (card.kind === "fundraiser") {
          const { data: row } = await admin.from("fundraisers")
            .select("status, deleted_at")
            .eq("id", card.record_id).eq("status", "published").is("deleted_at", null).maybeSingle();
          record = row;
        } else {
          const { data: row } = await admin.from("businesses")
            .select("status, is_flagged")
            .eq("id", card.record_id).eq("status", "active").eq("is_flagged", false).maybeSingle();
          record = row;
        }
      } catch {
        record = null;
      }
      return isHomepageHeroCardEligible(card, record, now) ? card : null;
    }));
    return checked.filter((card): card is HomepageHeroCard => card !== null);
  } catch {
    // Before migration 297 is applied the shell remains useful and the ring is empty.
    return [];
  }
}

export const getCachedHomepageHeroCards = unstable_cache(
  loadHomepageHeroCards,
  ["homepage-hero-cards-v1"],
  { revalidate: 240, tags: ["homepage-hero-cards"] }
);
