const MAX_TAGS = 8;
const MAX_TAG_LENGTH = 30;

export function validateBusinessTags(value) {
  if (!Array.isArray(value)) return { valid: false, error: "invalid" };
  if (value.length > MAX_TAGS) return { valid: false, error: "too_many" };

  const tags = [];
  const seen = new Set();
  for (const valueTag of value) {
    if (typeof valueTag !== "string") return { valid: false, error: "invalid" };
    const tag = valueTag.trim();
    if (!tag) return { valid: false, error: "empty" };
    if ([...tag].length > MAX_TAG_LENGTH) return { valid: false, error: "too_long" };
    const key = tag.toLocaleLowerCase();
    if (seen.has(key)) return { valid: false, error: "duplicate" };
    seen.add(key);
    tags.push(tag);
  }
  return { valid: true, tags };
}

export function parseBusinessTagsInput(value) {
  if (typeof value !== "string") return { valid: false, error: "invalid" };
  const tags = value.split(",").map((tag) => tag.trim()).filter(Boolean);
  return validateBusinessTags(tags);
}

function normalizeWebsite(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : "https://" + raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

export function buildBusinessProfileActions(business) {
  const actions = [];
  const phone = typeof business?.phone === "string" ? business.phone.trim() : "";
  const phoneLink = phone.replace(/[^\d+*#,;]/g, "");
  const phoneDigits = phone.replace(/\D/g, "");

  if (phoneDigits) actions.push({ kind: "call", href: "tel:" + phoneLink });
  if (phoneDigits) actions.push({ kind: "whatsapp", href: "https://wa.me/" + phoneDigits });

  const email = typeof business?.email === "string" ? business.email.trim() : "";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    actions.push({ kind: "email", href: "mailto:" + email });
  }

  const website = normalizeWebsite(business?.website);
  if (website) actions.push({ kind: "website", href: website });

  const address = [business?.address, business?.city, business?.state, business?.country]
    .filter((part) => typeof part === "string" && part.trim())
    .map((part) => part.trim())
    .join(", ");
  if (address) {
    actions.push({
      kind: "directions",
      href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(address),
    });
  }

  actions.push({ kind: "share", href: null });
  return actions;
}

export function getBusinessShareImage(heroImage, logo) {
  for (const image of [heroImage, logo]) {
    if (typeof image === "string" && image.trim()) return image.trim();
  }
  return null;
}
