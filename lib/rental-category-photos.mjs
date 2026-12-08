import { safeAbsoluteImageSrc } from "./image-host-rules.mjs";

export const RENTAL_CATEGORY_PHOTO_LIMIT = 8;

/** @typedef {"too_many" | "duplicate" | "invalid_url"} RentalCategoryPhotoError */

/**
 * @param {unknown} value
 * @param {string | null | undefined} mediaBaseUrl
 * @returns {{ valid: true, urls: string[] } | { valid: false, error: RentalCategoryPhotoError }}
 */
export function validateRentalCategoryPhotoUrls(value, mediaBaseUrl) {
  if (!Array.isArray(value)) return { valid: false, error: "invalid_url" };
  if (value.length > RENTAL_CATEGORY_PHOTO_LIMIT) return { valid: false, error: "too_many" };

  const urls = [];
  const seen = new Set();
  for (const candidate of value) {
    if (typeof candidate !== "string") return { valid: false, error: "invalid_url" };
    const safeUrl = safeAbsoluteImageSrc(candidate, mediaBaseUrl);
    if (!safeUrl || safeUrl.length > 2048) return { valid: false, error: "invalid_url" };
    if (seen.has(safeUrl)) return { valid: false, error: "duplicate" };
    seen.add(safeUrl);
    urls.push(safeUrl);
  }

  return { valid: true, urls };
}

/** @param {{ photo_urls?: unknown; photo_url?: unknown } | null | undefined} category */
export function getRentalCategoryInitialPhotoUrls(category) {
  const photos = Array.isArray(category?.photo_urls)
    ? category.photo_urls.filter((url) => typeof url === "string" && url.length > 0)
    : [];
  if (photos.length > 0) return [...photos];
  return typeof category?.photo_url === "string" && category.photo_url.length > 0
    ? [category.photo_url]
    : [];
}

/** @param {{ photo_urls?: unknown; photo_url?: unknown } | null | undefined} category */
export function buildRentalCategoryPhotoUrls(category) {
  const cover = typeof category?.photo_url === "string" ? category.photo_url.trim() : "";
  const rest = Array.isArray(category?.photo_urls)
    ? category.photo_urls.filter((url) => typeof url === "string").map((url) => url.trim())
    : [];
  const seen = new Set();
  const urls = [];
  for (const url of [cover, ...rest]) {
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
    if (urls.length === RENTAL_CATEGORY_PHOTO_LIMIT) break;
  }
  return urls;
}

/** @param {string[]} urls */
export function buildRentalCategoryPhotoFields(urls) {
  const photo_urls = [...urls];
  return { photo_urls, photo_url: photo_urls[0] ?? null };
}
