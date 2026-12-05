export function isHomepageHeroCardScheduled(card, now = new Date()) {
  if (!card.is_active) return false;
  if (card.starts_at && new Date(card.starts_at).getTime() > now.getTime()) return false;
  if (card.ends_at && new Date(card.ends_at).getTime() <= now.getTime()) return false;
  return true;
}

export function isHomepageHeroCardEligible(card, liveRecord, now = new Date()) {
  if (!isHomepageHeroCardScheduled(card, now)) return false;
  if (card.kind === "media") return true;
  if (!liveRecord || liveRecord.deleted_at) return false;
  if (card.kind === "event") {
    return liveRecord.visibility === "public"
      && liveRecord.status === "approved"
      && !!liveRecord.event_date
      && new Date(liveRecord.event_date).getTime() >= now.getTime();
  }
  if (card.kind === "fundraiser") return liveRecord.status === "published";
  return liveRecord.status === "active" && liveRecord.is_flagged !== true;
}

export async function checkAldrivaHeroPagePublicResult(check) {
  try {
    const result = await check();
    return result === true || result === false ? result : null;
  } catch {
    return null;
  }
}

export function shouldHideAldrivaHeroCard(publicResult) {
  return publicResult === false;
}

export function isValidHomepageHeroUrl(value) {
  if (typeof value !== "string" || value.length < 1 || value.length > 2048) return false;
  if (/[\s\\\u0000-\u001f\u007f]/u.test(value)) return false;
  if (/^\/([^/\\]|$)/u.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.length > 0;
  } catch {
    return false;
  }
}
