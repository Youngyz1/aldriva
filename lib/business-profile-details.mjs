import { safeAbsoluteImageSrc } from "./image-host-rules.mjs";

export const BUSINESS_PROFILE_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export const BUSINESS_SOCIAL_PLATFORMS = ["facebook", "instagram", "x", "tiktok", "youtube", "linkedin"];

const DAY_INDEX = Object.fromEntries(BUSINESS_PROFILE_DAYS.map((day, index) => [day, index]));
const WEEK_MINUTES = 7 * 24 * 60;
const MINUTES_PER_DAY = 24 * 60;
const SOCIAL_HOSTS = {
  facebook: ["facebook.com", "www.facebook.com", "m.facebook.com"],
  instagram: ["instagram.com", "www.instagram.com"],
  x: ["x.com", "www.x.com", "twitter.com", "www.twitter.com"],
  tiktok: ["tiktok.com", "www.tiktok.com"],
  youtube: ["youtube.com", "www.youtube.com", "youtu.be"],
  linkedin: ["linkedin.com", "www.linkedin.com"],
};
const TIME_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function parseJsonValue(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value, expected) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function minutesOfDay(value) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function overlapsWeeklyRanges(intervals) {
  for (let index = 0; index < intervals.length; index += 1) {
    for (let other = index + 1; other < intervals.length; other += 1) {
      const left = intervals[index];
      const right = intervals[other];
      if ((left.start < right.end && right.start < left.end) ||
          (left.start < right.end - WEEK_MINUTES && right.start - WEEK_MINUTES < left.end) ||
          (left.start < right.end + WEEK_MINUTES && right.start + WEEK_MINUTES < left.end)) {
        return true;
      }
    }
  }
  return false;
}

/** Matches the migration's weekly schedule shape and overlap constraint. */
export function validateBusinessOpeningHours(value) {
  const source = parseJsonValue(value);
  if (!isRecord(source) || Object.keys(source).some((day) => !BUSINESS_PROFILE_DAYS.includes(day))) {
    return { valid: false, error: "invalid" };
  }

  const hours = {};
  const intervals = [];
  for (const [day, entry] of Object.entries(source)) {
    if (!isRecord(entry)) return { valid: false, error: "invalid" };
    if (Object.prototype.hasOwnProperty.call(entry, "closed")) {
      if (!hasExactKeys(entry, ["closed"]) || entry.closed !== true) {
        return { valid: false, error: "invalid" };
      }
      hours[day] = { closed: true };
      continue;
    }

    if (!hasExactKeys(entry, ["ranges"]) || !Array.isArray(entry.ranges) || entry.ranges.length === 0) {
      return { valid: false, error: "invalid" };
    }

    const ranges = [];
    for (const range of entry.ranges) {
      if (!isRecord(range) || !hasExactKeys(range, ["open", "close"]) ||
          typeof range.open !== "string" || typeof range.close !== "string" ||
          !TIME_PATTERN.test(range.open) || !TIME_PATTERN.test(range.close)) {
        return { valid: false, error: "invalid" };
      }
      const openMinutes = minutesOfDay(range.open);
      const closeMinutes = minutesOfDay(range.close);
      if (openMinutes === closeMinutes) return { valid: false, error: "invalid" };
      const start = DAY_INDEX[day] * MINUTES_PER_DAY + openMinutes;
      const end = DAY_INDEX[day] * MINUTES_PER_DAY + closeMinutes + (closeMinutes < openMinutes ? MINUTES_PER_DAY : 0);
      intervals.push({ start, end });
      ranges.push({ open: range.open, close: range.close });
    }
    hours[day] = { ranges };
  }

  if (overlapsWeeklyRanges(intervals)) return { valid: false, error: "overlap" };
  return { valid: true, hours };
}

export function parseBusinessOpeningHours(value) {
  const result = validateBusinessOpeningHours(value);
  return result.valid ? result.hours : null;
}

export function createBusinessHoursEditorState(value) {
  const parsed = parseBusinessOpeningHours(value) ?? {};
  return Object.fromEntries(BUSINESS_PROFILE_DAYS.map((day) => [day, parsed[day] ?? { closed: true }]));
}

function isValidHttpsGalleryUrl(value) {
  if (typeof value !== "string" || [...value].length > 2048 || value !== value.trim() || /\s/.test(value)) return false;
  if (!/^https:\/\/[^/]+(?:\/.*)?$/i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** `normalizeAllowedImageUrl` must apply the same host allowlist as safeImageSrc. */
export function validateBusinessGallery(value, normalizeAllowedImageUrl = safeAbsoluteImageSrc) {
  const source = parseJsonValue(value);
  if (!Array.isArray(source)) return { valid: false, error: "invalid" };
  if (source.length > 12) return { valid: false, error: "too_many" };
  if (typeof normalizeAllowedImageUrl !== "function") return { valid: false, error: "invalid" };

  const gallery = [];
  for (const photo of source) {
    if (!isRecord(photo) || !hasExactKeys(photo, ["url", "alt"]) ||
        typeof photo.url !== "string" || typeof photo.alt !== "string") {
      return { valid: false, error: "invalid" };
    }
    if (!isValidHttpsGalleryUrl(photo.url)) return { valid: false, error: "invalid_url" };
    const url = normalizeAllowedImageUrl(photo.url);
    if (typeof url !== "string" || !isValidHttpsGalleryUrl(url)) return { valid: false, error: "invalid_url" };
    const alt = photo.alt;
    if (!alt || alt !== alt.trim() || [...alt].length > 300) return { valid: false, error: "invalid_alt" };
    gallery.push({ url, alt });
  }
  return { valid: true, gallery };
}

export function parseBusinessGallery(value, normalizeAllowedImageUrl = safeAbsoluteImageSrc) {
  const result = validateBusinessGallery(value, normalizeAllowedImageUrl);
  return result.valid ? result.gallery : null;
}

function validSocialUrl(platform, value) {
  if (typeof value !== "string" || [...value].length > 2048 || value !== value.trim() || /\s/.test(value) ||
      !/^https:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    const hostsPattern = SOCIAL_HOSTS[platform]
      ?.map((host) => host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|");
    const databasePattern = hostsPattern ? new RegExp(`^https://(?:${hostsPattern})/[^\\s]+$`, "i") : null;
    if (url.protocol !== "https:" || url.username || url.password || !databasePattern?.test(value) ||
        !SOCIAL_HOSTS[platform]?.includes(url.hostname.toLowerCase())) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

export function validateBusinessSocialLinks(value) {
  const source = parseJsonValue(value);
  if (!isRecord(source)) return { valid: false, error: "invalid" };
  const links = {};
  for (const [platform, link] of Object.entries(source)) {
    if (!BUSINESS_SOCIAL_PLATFORMS.includes(platform) || typeof link !== "string") {
      return { valid: false, error: "invalid" };
    }
    const url = validSocialUrl(platform, link);
    if (!url) return { valid: false, error: "invalid_url", platform };
    links[platform] = url;
  }
  return { valid: true, links };
}

export function parseBusinessSocialLinks(value) {
  const result = validateBusinessSocialLinks(value);
  return result.valid ? result.links : null;
}

export function isValidBusinessTimezone(value) {
  if (value === null) return true;
  if (typeof value !== "string" || !value || value !== value.trim() || [...value].length > 100) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function validateBusinessTimezone(value) {
  if (value === null) return { valid: true, timezone: null };
  if (!isValidBusinessTimezone(value)) return { valid: false, error: "invalid" };
  return { valid: true, timezone: value };
}

function weekdayKey(date, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { ...(timeZone ? { timeZone } : {}), weekday: "short" }).formatToParts(date);
    const weekday = parts.find((part) => part.type === "weekday")?.value;
    const index = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[weekday];
    return Number.isInteger(index) ? BUSINESS_PROFILE_DAYS[index] : null;
  } catch {
    return null;
  }
}

function timeParts(date, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    const day = { Sun: 6, Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5 }[values.weekday];
    const hour = Number(values.hour);
    const minute = Number(values.minute);
    if (!Number.isInteger(day) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    return { day, minuteOfDay: hour * 60 + minute };
  } catch {
    return null;
  }
}

/** Returns status only for a non-empty valid schedule and valid IANA timezone. */
export function getBusinessOpeningStatus(value, timezone, now = new Date()) {
  if (typeof timezone !== "string" || !isValidBusinessTimezone(timezone)) return null;
  const validation = validateBusinessOpeningHours(value);
  if (!validation.valid || Object.keys(validation.hours).length === 0) return null;
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) return null;
  const local = timeParts(date, timezone);
  if (!local) return null;
  const current = local.day * MINUTES_PER_DAY + local.minuteOfDay;
  const intervals = [];

  for (const [day, entry] of Object.entries(validation.hours)) {
    if (entry.closed) continue;
    const dayStart = DAY_INDEX[day] * MINUTES_PER_DAY;
    for (const range of entry.ranges) {
      const openMinutes = minutesOfDay(range.open);
      const closeMinutes = minutesOfDay(range.close);
      let end = dayStart + closeMinutes + (closeMinutes < openMinutes ? MINUTES_PER_DAY : 0);
      // The saved 23:59 close is treated as the end of the local calendar day.
      if (closeMinutes === 23 * 60 + 59 && closeMinutes > openMinutes) end = dayStart + MINUTES_PER_DAY;
      intervals.push({ start: dayStart + openMinutes, end });
    }
  }

  const isOpen = intervals.some((interval) => [-WEEK_MINUTES, 0, WEEK_MINUTES].some((shift) =>
    interval.start + shift <= current && current < interval.end + shift
  ));
  const todayEntry = validation.hours[BUSINESS_PROFILE_DAYS[local.day]];
  const isOpen24Hours = Boolean(isOpen && todayEntry && "ranges" in todayEntry &&
    todayEntry.ranges.length === 1 && todayEntry.ranges[0].open === "00:00" && todayEntry.ranges[0].close === "23:59");
  let nextStart = null;
  for (const interval of intervals) {
    for (const shift of [0, WEEK_MINUTES, WEEK_MINUTES * 2]) {
      const candidate = interval.start + shift;
      if (candidate > current && (nextStart === null || candidate < nextStart)) nextStart = candidate;
    }
  }
  const nextMinute = nextStart === null ? null : nextStart % WEEK_MINUTES;
  return {
    isOpen,
    isOpen24Hours,
    today: BUSINESS_PROFILE_DAYS[local.day],
    nextOpen: nextMinute === null ? null : {
      day: BUSINESS_PROFILE_DAYS[Math.floor(nextMinute / MINUTES_PER_DAY)],
      minuteOfDay: nextMinute % MINUTES_PER_DAY,
    },
  };
}

export function getBusinessDayKey(date = new Date(), timeZone) {
  return weekdayKey(date instanceof Date ? date : new Date(date), timeZone);
}

export function formatBusinessTime(minuteOfDay, locale = "en") {
  const date = new Date(Date.UTC(2020, 0, 1, Math.floor(minuteOfDay / 60), minuteOfDay % 60));
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: locale === "fr" ? "h23" : "h12",
  }).format(date);
}
