const MAX_LINK_LENGTH = 2048;

export function validateHomepageHeroRequestPayload(value, normalizeLink) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "invalid_request" };
  }

  const input = value;
  const link = typeof input.link === "string" ? input.link.trim() : "";
  if (!link || link.length > MAX_LINK_LENGTH || (!link.startsWith("/") && !/^https:\/\//i.test(link)) || link.startsWith("//")) {
    return { ok: false, reason: "invalid_link" };
  }

  let storedLink;
  try {
    storedLink = normalizeLink(link);
  } catch {
    return { ok: false, reason: "invalid_link" };
  }
  if (typeof storedLink !== "string" || !storedLink) {
    return { ok: false, reason: "invalid_link" };
  }

  return { ok: true, value: { link_url: storedLink } };
}

export function canSubmitHomepageHeroRequest({ hasPending, rateLimit }) {
  if (hasPending) return { allowed: false, reason: "pending" };
  if (rateLimit?.unavailable) return { allowed: false, reason: "rate_limit_unavailable" };
  if (!rateLimit?.allowed) return { allowed: false, reason: "rate_limited" };
  return { allowed: true, reason: null };
}

export function decideHomepageHeroRequest({ requestStatus, action, slot, openSlots }) {
  if (requestStatus !== "pending") return { ok: false, reason: "already_decided" };
  if (action === "decline") return { ok: true, status: "declined", slot: null };
  if (action !== "approve") return { ok: false, reason: "invalid_action" };
  if (!Array.isArray(openSlots) || openSlots.length === 0) return { ok: false, reason: "no_open_slots" };
  if (!Number.isInteger(slot) || slot < 1 || slot > 30 || !openSlots.includes(slot)) {
    return { ok: false, reason: "slot_unavailable" };
  }
  return { ok: true, status: "approved", slot };
}

export function decideHomepageHeroManualRequest({ requestStatus, slot, openSlots, hasPicture, titleEn }) {
  if (requestStatus !== "pending") return { ok: false, reason: "already_decided" };
  if (!Array.isArray(openSlots) || openSlots.length === 0) return { ok: false, reason: "no_open_slots" };
  if (!Number.isInteger(slot) || slot < 1 || slot > 30 || !openSlots.includes(slot)) {
    return { ok: false, reason: "slot_unavailable" };
  }
  if (!hasPicture) return { ok: false, reason: "missing_picture" };
  if (typeof titleEn !== "string" || !titleEn.trim()) return { ok: false, reason: "title_required" };
  return { ok: true, status: "approved", slot };
}
