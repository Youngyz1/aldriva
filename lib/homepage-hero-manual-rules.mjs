import { isPublicHomepageHeroHostname } from "./homepage-hero-link-safety.mjs";

const MAX_LINK_LENGTH = 2048;
const MAX_TITLE_LENGTH = 180;

export function validateHomepageHeroManualPayload(value, normalizeLink, limits) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "invalid_request" };
  }

  const input = value;
  const rawLink = typeof input.link === "string" ? input.link : "";
  const link = rawLink.trim();
  if (!link || rawLink.length > MAX_LINK_LENGTH || link.length > MAX_LINK_LENGTH ||
      (!link.startsWith("/") && !/^https:\/\//i.test(link)) || link.startsWith("//")) {
    return { ok: false, reason: "invalid_link" };
  }

  let normalized;
  try {
    normalized = normalizeLink(link);
  } catch {
    return { ok: false, reason: "invalid_link" };
  }
  const storedLink = typeof normalized === "string" ? normalized : normalized?.storedLink;
  const linkKind = typeof normalized === "object" ? normalized.kind : null;
  const url = typeof normalized === "object" && normalized.fetchUrl instanceof URL
    ? normalized.fetchUrl
    : null;
  let absoluteUrl = null;
  if (/^https:\/\//i.test(link)) {
    try { absoluteUrl = new URL(link); } catch { return { ok: false, reason: "invalid_link" }; }
  }
  if (typeof storedLink !== "string" || !storedLink ||
      (absoluteUrl && !isPublicHomepageHeroHostname(absoluteUrl.hostname)) ||
      (linkKind === "external" && (!url || !isPublicHomepageHeroHostname(url.hostname)))) {
    return { ok: false, reason: "invalid_link" };
  }

  const titleEnRaw = typeof input.titleEn === "string" ? input.titleEn : "";
  const titleFrRaw = typeof input.titleFr === "string" ? input.titleFr : "";
  const titleEn = titleEnRaw.trim();
  const titleFrInput = titleFrRaw.trim();
  if (!titleEn || titleEnRaw.length > MAX_TITLE_LENGTH || titleFrRaw.length > MAX_TITLE_LENGTH) {
    return { ok: false, reason: "invalid_title" };
  }
  if (!Number.isInteger(input.imageSize) || input.imageSize <= 0 || input.imageSize > limits.maxBytes ||
      typeof input.imageType !== "string" || !limits.allowedTypes.includes(input.imageType)) {
    return { ok: false, reason: "invalid_image" };
  }

  return {
    ok: true,
    value: {
      link_url: storedLink,
      title_en: titleEn,
      title_fr: titleFrInput || titleEn,
    },
  };
}

export function shouldOfferHomepageHeroManualFallback(error) {
  const message = typeof error === "string"
    ? error.toLowerCase()
    : error && typeof error.message === "string"
      ? error.message.toLowerCase()
      : "";
  return message.includes("timed out") || message.includes("timeout") ||
    message.includes("could not be read publicly") ||
    message.includes("does not provide a readable page") ||
    message.includes("no share picture was found") ||
    message.includes("share image is not a supported") ||
    message.includes("share image format is not supported");
}

export function homepageHeroManualErrorKey(error) {
  const message = typeof error === "string"
    ? error.toLowerCase()
    : error && typeof error.message === "string"
      ? error.message.toLowerCase()
      : "";
  if (message.includes("aldriva path") || message.includes("credentials") || message.includes("private host")) return "invalidLink";
  if (message.includes("english title")) return "invalidTitle";
  if (message.includes("picture") || message.includes("image") || message.includes("upload")) return "invalidImage";
  return "publishFailed";
}
