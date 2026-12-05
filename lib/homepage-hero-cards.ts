import "server-only";

import { unstable_cache } from "next/cache";
import { after } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isAldrivaHeroPagePublic, isAldrivaHomepageHeroLink, isManagedHomepageHeroVideoUrl, normalizeHomepageHeroCardLink } from "@/lib/homepage-hero-link-preview";
import { checkAldrivaHeroPagePublicResult, isHomepageHeroCardEligible, shouldHideAldrivaHeroCard, type HeroCardLiveRecord } from "@/lib/homepage-hero-card-eligibility.mjs";
import { stripAldrivaTitleSuffix } from "@/lib/homepage-hero-link-safety.mjs";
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

const ALDRIVA_STATUS_CACHE_MS = 5 * 60 * 1000;
const ALDRIVA_STATUS_TIMEOUT_MS = 1200;
const ALDRIVA_STATUS_CONCURRENCY = 4;
const aldrivaPageStatusCache = new Map<string, { isPublic: boolean; checkedAt: number }>();
const aldrivaPageChecksInFlight = new Set<string>();
let aldrivaPageCacheGeneration = 0;

export function invalidateHomepageHeroPublicStatusCache() {
  aldrivaPageCacheGeneration += 1;
  aldrivaPageStatusCache.clear();
}

function scheduleAldrivaPageChecks(paths: string[]) {
  const queued = [...new Set(paths)].filter((path) => !aldrivaPageChecksInFlight.has(path));
  if (!queued.length) return;
  queued.forEach((path) => aldrivaPageChecksInFlight.add(path));
  const generation = aldrivaPageCacheGeneration;
  try {
    after(async () => {
      try {
        for (let index = 0; index < queued.length; index += ALDRIVA_STATUS_CONCURRENCY) {
          const batch = queued.slice(index, index + ALDRIVA_STATUS_CONCURRENCY);
          await Promise.all(batch.map(async (path) => {
            try {
              const result = await checkAldrivaHeroPagePublicResult(
                () => isAldrivaHeroPagePublic(path, ALDRIVA_STATUS_TIMEOUT_MS),
              );
              if (result !== null && generation === aldrivaPageCacheGeneration) {
                aldrivaPageStatusCache.set(path, { isPublic: result, checkedAt: Date.now() });
              }
            } finally {
              aldrivaPageChecksInFlight.delete(path);
            }
          }));
        }
      } finally {
        queued.forEach((path) => aldrivaPageChecksInFlight.delete(path));
      }
    });
  } catch {
    queued.forEach((path) => aldrivaPageChecksInFlight.delete(path));
  }
}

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
    const checked = await Promise.all(scheduled.slice(0, 30).map(async (card) => {
      let normalizedLink;
      try {
        normalizedLink = normalizeHomepageHeroCardLink(card.link_url);
      } catch {
        return null;
      }
      const linkedCard = {
        ...card,
        link_url: normalizedLink.storedLink,
        title_en: stripAldrivaTitleSuffix(card.title_en),
        title_fr: stripAldrivaTitleSuffix(card.title_fr),
        alt_text_en: stripAldrivaTitleSuffix(card.alt_text_en),
        alt_text_fr: stripAldrivaTitleSuffix(card.alt_text_fr),
      };
      const safeCard = linkedCard.video_url && !isManagedHomepageHeroVideoUrl(linkedCard.video_url)
        ? { ...linkedCard, video_url: null }
        : linkedCard;
      if (safeCard.kind === "media" || !safeCard.record_id) return safeCard.kind === "media" ? safeCard : null;
      let record: HeroCardLiveRecord = null;
      try {
        if (safeCard.kind === "event") {
          const { data: row } = await admin.from("events")
            .select("status, visibility, deleted_at, event_date")
            .eq("id", safeCard.record_id).eq("visibility", "public").eq("status", "approved")
            .is("deleted_at", null).gte("event_date", now.toISOString()).maybeSingle();
          record = row;
        } else if (safeCard.kind === "fundraiser") {
          const { data: row } = await admin.from("fundraisers")
            .select("status, deleted_at")
            .eq("id", safeCard.record_id).eq("status", "published").is("deleted_at", null).maybeSingle();
          record = row;
        } else {
          const { data: row } = await admin.from("businesses")
            .select("status, is_flagged")
            .eq("id", safeCard.record_id).eq("status", "active").eq("is_flagged", false).maybeSingle();
          record = row;
        }
      } catch {
        record = null;
      }
      return isHomepageHeroCardEligible(safeCard, record, now) ? safeCard : null;
    }));
    return checked.filter((card): card is HomepageHeroCard => card !== null);
  } catch {
    // Before migration 297 is applied the shell remains useful and the ring is empty.
    return [];
  }
}

const getCachedHomepageHeroBaseCards = unstable_cache(
  loadHomepageHeroCards,
  ["homepage-hero-cards-v3"],
  { revalidate: 240, tags: ["homepage-hero-cards"] }
);

export async function getCachedHomepageHeroCards(): Promise<HomepageHeroCard[]> {
  const cards = await getCachedHomepageHeroBaseCards();
  const now = Date.now();
  const toCheck: string[] = [];
  const visible: HomepageHeroCard[] = [];

  for (const card of cards) {
    let normalizedLink;
    try {
      normalizedLink = normalizeHomepageHeroCardLink(card.link_url);
    } catch {
      continue;
    }
    if (isAldrivaHomepageHeroLink(card.link_url)) {
      const cached = aldrivaPageStatusCache.get(normalizedLink.storedLink);
      if (!cached || now - cached.checkedAt >= ALDRIVA_STATUS_CACHE_MS) {
        toCheck.push(normalizedLink.storedLink);
      }
      if (cached && shouldHideAldrivaHeroCard(cached.isPublic)) continue;
    }
    visible.push({ ...card, link_url: normalizedLink.storedLink });
  }

  scheduleAldrivaPageChecks(toCheck);
  return visible;
}
