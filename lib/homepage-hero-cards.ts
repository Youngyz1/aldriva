import "server-only";

import { io, unstable_cache } from "next/cache";
import { after } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isAldrivaHeroPagePublic, isAldrivaHomepageHeroLink, isManagedHomepageHeroVideoUrl, normalizeHomepageHeroCardLink } from "@/lib/homepage-hero-link-preview";
import { checkAldrivaHeroPagePublicResult, isHomepageHeroCardEligible, isHomepageHeroCardScheduled, shouldHideAldrivaHeroCard, type HeroCardLiveRecord } from "@/lib/homepage-hero-card-eligibility.mjs";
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
const aldrivaRecordStatusCache = new Map<string, { isEligible: boolean; checkedAt: number }>();
const aldrivaPageChecksInFlight = new Set<string>();
const aldrivaRecordChecksInFlight = new Set<string>();
let aldrivaPageCacheGeneration = 0;

export function invalidateHomepageHeroPublicStatusCache() {
  aldrivaPageCacheGeneration += 1;
  aldrivaPageStatusCache.clear();
  aldrivaRecordStatusCache.clear();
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

function scheduleAldrivaRecordChecks(cards: HomepageHeroCard[], now: Date) {
  const uniqueCards = new Map<string, HomepageHeroCard>();
  for (const card of cards) {
    if (card.kind !== "media" && card.record_id) {
      uniqueCards.set(`${card.kind}:${card.record_id}`, card);
    }
  }
  const queued = [...uniqueCards.entries()].filter(([key]) => !aldrivaRecordChecksInFlight.has(key));
  if (!queued.length) return;

  queued.forEach(([key]) => aldrivaRecordChecksInFlight.add(key));
  const generation = aldrivaPageCacheGeneration;
  try {
    after(async () => {
      try {
        const admin = createSupabaseAdmin();
        for (let index = 0; index < queued.length; index += ALDRIVA_STATUS_CONCURRENCY) {
          const batch = queued.slice(index, index + ALDRIVA_STATUS_CONCURRENCY);
          await Promise.all(batch.map(async ([key, card]) => {
            try {
              let result: { data: HeroCardLiveRecord; error: unknown };
              if (card.kind === "event") {
                result = await admin.from("events").select("status, visibility, deleted_at, event_date").eq("id", card.record_id!).maybeSingle();
              } else if (card.kind === "fundraiser") {
                result = await admin.from("fundraisers").select("status, deleted_at").eq("id", card.record_id!).maybeSingle();
              } else {
                result = await admin.from("businesses").select("status, is_flagged").eq("id", card.record_id!).maybeSingle();
              }
              if (!result.error && generation === aldrivaPageCacheGeneration) {
                aldrivaRecordStatusCache.set(key, {
                  isEligible: isHomepageHeroCardEligible(card, result.data, now),
                  checkedAt: Date.now(),
                });
              }
            } finally {
              aldrivaRecordChecksInFlight.delete(key);
            }
          }));
        }
      } catch {
        // An unavailable check leaves the last clear result or visible card in place.
      } finally {
        queued.forEach(([key]) => aldrivaRecordChecksInFlight.delete(key));
      }
    });
  } catch {
    queued.forEach(([key]) => aldrivaRecordChecksInFlight.delete(key));
  }
}

async function loadHomepageHeroCards(): Promise<HomepageHeroCard[]> {
  try {
    const admin = createSupabaseAdmin();
    const { data, error } = await admin
      .from("homepage_hero_cards")
      .select("id, slot, kind, record_id, title_en, title_fr, alt_text_en, alt_text_fr, poster_url, video_url, link_url, is_active, starts_at, ends_at")
      .eq("is_active", true)
      .order("slot", { ascending: true });
    if (error || !data?.length) return [];

    const normalizedCards = (data as HomepageHeroCard[]).slice(0, 30).map((card) => {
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
      return safeCard;
    });
    return normalizedCards.filter((card): card is HomepageHeroCard => card !== null);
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
  await io();
  const cards = await getCachedHomepageHeroBaseCards();
  const now = new Date();
  const toCheck: string[] = [];
  const visible: HomepageHeroCard[] = [];

  for (const card of cards) {
    if (!isHomepageHeroCardScheduled(card, now)) continue;
    let normalizedLink;
    try {
      normalizedLink = normalizeHomepageHeroCardLink(card.link_url);
    } catch {
      continue;
    }
    if (isAldrivaHomepageHeroLink(card.link_url)) {
      const cached = aldrivaPageStatusCache.get(normalizedLink.storedLink);
      if (!cached || now.getTime() - cached.checkedAt >= ALDRIVA_STATUS_CACHE_MS) {
        toCheck.push(normalizedLink.storedLink);
      }
      if (cached && shouldHideAldrivaHeroCard(cached.isPublic)) continue;
    }
    visible.push({ ...card, link_url: normalizedLink.storedLink });
  }

  scheduleAldrivaPageChecks(toCheck);
  const filteredByClearStatus = visible.filter((card) => {
    if (card.kind === "media" || !card.record_id) return card.kind === "media";
    const cached = aldrivaRecordStatusCache.get(`${card.kind}:${card.record_id}`);
    return !cached || now.getTime() - cached.checkedAt >= ALDRIVA_STATUS_CACHE_MS || cached.isEligible;
  });
  scheduleAldrivaRecordChecks(filteredByClearStatus, now);
  return filteredByClearStatus;
}
