import { safeAbsoluteImageSrc } from "./image-host-rules.mjs";

const MAX_PHOTOS = 8;
const PHOTO_DETAIL_LIMITS = Object.freeze({ label: 80, description: 500, alt: 300 });

/** Return a safe, unique, bounded public photo list with the selected cover first. */
export function buildPublicItemPhotoUrls(photoList, coverUrl, options = {}) {
  const coverFirst = options.coverFirst !== false;
  const candidates = Array.isArray(photoList) ? photoList : [];
  const ordered = coverFirst ? [coverUrl, ...candidates] : [...candidates, coverUrl];
  const seen = new Set();
  const urls = [];

  for (const candidate of ordered) {
    const safeUrl = safeAbsoluteImageSrc(candidate, options.mediaBaseUrl);
    if (!safeUrl || safeUrl.length > 2048 || seen.has(safeUrl)) continue;
    seen.add(safeUrl);
    urls.push(safeUrl);
    if (urls.length === MAX_PHOTOS) break;
  }

  return urls;
}

/** Keep only approved, bounded detail fields keyed by a URL in the public list. */
export function buildPublicItemPhotoDetails(value, photoUrls) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(photoUrls)) return {};
  const selected = new Set(photoUrls);
  const details = {};

  for (const [url, fields] of Object.entries(value)) {
    if (!selected.has(url) || !fields || typeof fields !== "object" || Array.isArray(fields)) continue;
    const clean = {};
    for (const [key, max] of Object.entries(PHOTO_DETAIL_LIMITS)) {
      const field = fields[key];
      if (typeof field !== "string") continue;
      const trimmed = field.trim();
      if (trimmed && trimmed.length <= max) clean[key] = trimmed;
    }
    if (Object.keys(clean).length) details[url] = clean;
  }

  return details;
}

/** Convert a safe list and details map to the PhotoGallery's public shape. */
export function buildPhotoGalleryPhotos(photoUrls, photoDetails, fallbackAlt) {
  if (!Array.isArray(photoUrls)) return [];
  const details = buildPublicItemPhotoDetails(photoDetails, photoUrls);
  return photoUrls.map((url) => ({
    url,
    alt: details[url]?.alt || fallbackAlt,
    label: details[url]?.label || null,
  }));
}
