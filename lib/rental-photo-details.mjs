export const RENTAL_PHOTO_LIMITS = Object.freeze({ label: 80, description: 500, alt: 300 });

const DETAIL_KEYS = new Set(Object.keys(RENTAL_PHOTO_LIMITS));

function isRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** Keep only photo metadata whose URL is still in the selected gallery. */
export function pruneRentalPhotoDetails(value, photoUrls) {
  if (!isRecord(value) || !Array.isArray(photoUrls)) return {};
  const selected = new Set(photoUrls.filter((url) => typeof url === "string"));
  const details = {};

  for (const [url, fields] of Object.entries(value)) {
    if (!selected.has(url) || !isRecord(fields)) continue;
    const clean = {};
    for (const key of DETAIL_KEYS) {
      if (typeof fields[key] === "string") clean[key] = fields[key];
    }
    if (Object.keys(clean).length) details[url] = clean;
  }

  return details;
}

/** Validate and normalize the database photo_details shape. */
export function validateRentalPhotoDetails(value, photoUrls) {
  if (!isRecord(value)) return { valid: false, error: "invalid" };
  if (!Array.isArray(photoUrls)) return { valid: false, error: "invalid" };

  const keys = Object.keys(value);
  if (keys.length > 8) return { valid: false, error: "too_many" };
  const selected = new Set(photoUrls);
  const details = {};

  for (const [url, fields] of Object.entries(value)) {
    if (typeof url !== "string" || !selected.has(url)) {
      return { valid: false, error: "not_in_list" };
    }
    if (!isRecord(fields)) return { valid: false, error: "invalid" };

    const clean = {};
    for (const [key, raw] of Object.entries(fields)) {
      if (!DETAIL_KEYS.has(key) || typeof raw !== "string") {
        return { valid: false, error: "invalid" };
      }
      const value = raw.trim();
      if (value.length > RENTAL_PHOTO_LIMITS[key]) {
        return { valid: false, error: `${key}_too_long` };
      }
      if (value) clean[key] = value;
    }

    if (Object.keys(clean).length) details[url] = clean;
  }

  return { valid: true, details };
}

/** Build the persisted cover, ordered list, and metadata together. */
export function buildRentalItemPhotoFields(photoUrls, photoDetails) {
  const urls = Array.isArray(photoUrls) ? [...photoUrls] : [];
  return {
    photo_urls: urls,
    photo_url: urls[0] ?? null,
    photo_details: pruneRentalPhotoDetails(photoDetails, urls),
  };
}

/** Legacy vehicle rows may have only photo_url; use it when photo_urls is empty. */
export function getInitialRentalVehiclePhotoUrls(vehicle) {
  const source = Array.isArray(vehicle?.photo_urls) && vehicle.photo_urls.length
    ? vehicle.photo_urls
    : [vehicle?.photo_url];
  const urls = [];
  for (const item of source) {
    const url = typeof item === "string" ? item.trim() : "";
    if (url && !urls.includes(url)) urls.push(url);
    if (urls.length === 8) break;
  }
  return urls;
}

function optionalText(value, max, field) {
  if (value === undefined || value === null || value === "") return { valid: true, value: null };
  if (typeof value !== "string") return { valid: false, error: `${field}_invalid` };
  const clean = value.trim();
  if (clean.length > max) return { valid: false, error: `${field}_too_long` };
  return { valid: true, value: clean || null };
}

function optionalCoordinate(value, field, min, max) {
  if (value === undefined || value === null || value === "") return { valid: true, value: null };
  if (typeof value !== "number" && typeof value !== "string") {
    return { valid: false, error: `${field}_invalid` };
  }
  const raw = typeof value === "number" ? value : value.trim();
  if (raw === "") return { valid: true, value: null };
  const numeric = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(numeric)) return { valid: false, error: `${field}_invalid` };
  if (numeric < min || numeric > max) return { valid: false, error: `${field}_out_of_range` };
  return { valid: true, value: Math.round(numeric * 1_000_000) / 1_000_000 };
}

/** Validate nullable per-vehicle location fields against migration 319. */
export function validateRentalVehicleLocation(value) {
  if (!isRecord(value)) return { valid: false, error: "location_invalid" };

  const fields = [
    ["locationLabel", "location_label", 120],
    ["addressLine", "address_line", 300],
    ["city", "city", 120],
    ["region", "region", 120],
  ];
  const location = {};
  for (const [sourceKey, targetKey, max] of fields) {
    const result = optionalText(value[sourceKey], max, targetKey);
    if (!result.valid) return result;
    location[targetKey] = result.value;
  }

  const rawCountry = value.country;
  if (rawCountry === undefined || rawCountry === null || rawCountry === "") {
    location.country = null;
  } else if (typeof rawCountry !== "string") {
    return { valid: false, error: "country_invalid" };
  } else {
    const country = rawCountry.trim().toUpperCase();
    if (country && !/^[A-Z]{2}$/.test(country)) return { valid: false, error: "country_invalid" };
    location.country = country || null;
  }

  const latitude = optionalCoordinate(value.latitude, "latitude", -90, 90);
  if (!latitude.valid) return latitude;
  const longitude = optionalCoordinate(value.longitude, "longitude", -180, 180);
  if (!longitude.valid) return longitude;
  if ((latitude.value === null) !== (longitude.value === null)) {
    return { valid: false, error: "coordinates_incomplete" };
  }
  location.latitude = latitude.value;
  location.longitude = longitude.value;

  return { valid: true, location };
}
