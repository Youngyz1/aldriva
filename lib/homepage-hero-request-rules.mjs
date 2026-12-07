const MAX_LINK_LENGTH = 2048;
const MAX_TITLE_LENGTH = 180;
const DEFAULT_PENDING_LIMIT = 5;
const DEFAULT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

export function isHomepageHeroRequestImageKey(key, userId) {
  if (typeof key !== "string" || typeof userId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) return false;
  const safeUserId = userId.toLowerCase();
  return new RegExp(`^(?:homepage-hero-requests/${safeUserId}/[A-Za-z0-9._-]+|cms/${safeUserId}/(?:homepage-hero-requests/)?[0-9a-f-]+\\.webp)$`, "i").test(key) &&
    !key.split("/").includes("..") && !/[\\\s\u0000-\u001f]/.test(key);
}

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

export function validateHomepageHeroRequesterMedia(value, limits = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "invalid_media" };
  }
  const input = value;
  const titleEn = typeof input.titleEn === "string" ? input.titleEn.trim() : "";
  const titleFr = typeof input.titleFr === "string" ? input.titleFr.trim() : "";
  const imageType = typeof input.imageType === "string" ? input.imageType : "";
  const imageSize = input.imageSize;
  const imageBase64 = typeof input.imageBase64 === "string" ? input.imageBase64 : "";
  const maxBytes = limits.maxBytes ?? 10 * 1024 * 1024;
  const allowedTypes = limits.allowedTypes ?? DEFAULT_IMAGE_TYPES;
  if (!titleEn || titleEn.length > MAX_TITLE_LENGTH || titleFr.length > MAX_TITLE_LENGTH ||
      /[\u0000-\u001f\u007f]/.test(titleEn + titleFr)) {
    return { ok: false, reason: "invalid_title" };
  }
  if (!Number.isInteger(imageSize) || imageSize <= 0 || imageSize > maxBytes ||
      !allowedTypes.includes(imageType)) {
    return { ok: false, reason: "invalid_image" };
  }
  const padding = imageBase64.endsWith("==") ? 2 : imageBase64.endsWith("=") ? 1 : 0;
  const decodedSize = Math.floor(imageBase64.length * 3 / 4) - padding;
  if (!imageBase64 || imageBase64.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(imageBase64) ||
      decodedSize !== imageSize || imageBase64.length > Math.ceil(maxBytes / 3) * 4) {
    return { ok: false, reason: "invalid_image" };
  }
  return {
    ok: true,
    value: {
      title_en: titleEn,
      title_fr: titleFr,
      image_type: imageType,
      image_size: imageSize,
      image_base64: imageBase64,
    },
  };
}

export function canCreateHomepageHeroRequest({ pendingCount, limit = DEFAULT_PENDING_LIMIT }) {
  if (!Number.isInteger(pendingCount) || pendingCount < 0 || !Number.isInteger(limit) || limit < 1) {
    return { allowed: false, reason: "invalid_count" };
  }
  return pendingCount < limit
    ? { allowed: true, reason: null }
    : { allowed: false, reason: "pending_limit" };
}

export function decideHomepageHeroRequest({ requestStatus, action, slot, openSlots }) {
  if (requestStatus !== "pending") return { ok: false, reason: "already_decided" };
  if (action === "decline") return { ok: true, status: "declined", slot: null };
  if (action !== "approve" && action !== "accept") return { ok: false, reason: "invalid_action" };
  if (!Array.isArray(openSlots) || openSlots.length === 0) return { ok: false, reason: "no_open_slots" };
  if (!Number.isInteger(slot) || slot < 1 || slot > 30 || !openSlots.includes(slot)) {
    return { ok: false, reason: "slot_unavailable" };
  }
  return { ok: true, status: "published", slot };
}

export function decideHomepageHeroManualRequest({ requestStatus, slot, openSlots, hasPicture, titleEn }) {
  if (requestStatus !== "pending") return { ok: false, reason: "already_decided" };
  if (!Array.isArray(openSlots) || openSlots.length === 0) return { ok: false, reason: "no_open_slots" };
  if (!Number.isInteger(slot) || slot < 1 || slot > 30 || !openSlots.includes(slot)) {
    return { ok: false, reason: "slot_unavailable" };
  }
  if (!hasPicture) return { ok: false, reason: "missing_picture" };
  if (typeof titleEn !== "string" || !titleEn.trim()) return { ok: false, reason: "title_required" };
  return { ok: true, status: "published", slot };
}
