export const RENTAL_MAX_DURATION_DAYS = 30;
export const SEARCH_MAX_DAYS_AHEAD = 365;

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function validCalendarDate(value) {
  if (typeof value !== "string") return null;
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const timestamp = Date.UTC(year, month - 1, day);
  const date = new Date(timestamp);
  if (
    !Number.isFinite(timestamp) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return null;
  return timestamp;
}

function dateInTimezone(now, timeZone) {
  let date;
  try {
    date = now instanceof Date ? now : new Date(now);
  } catch {
    return null;
  }
  if (!Number.isFinite(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const result = `${values.year}-${values.month}-${values.day}`;
    return validCalendarDate(result) === null ? null : result;
  } catch {
    return null;
  }
}

/**
 * Search-only date validation. The caller supplies the already selected business
 * timezone; no booking minimum-notice rule is applied here.
 */
export function validateRentalSearchDates(input = {}) {
  const values = input && typeof input === "object" ? input : {};
  const { start, end, timeZone, now = new Date() } = values;
  const hasDateInput = [start, end].some((value) => value !== undefined && value !== null && value !== "");
  if (!hasDateInput) return { valid: true, hasDateFilter: false, start: "", end: "" };

  const startTimestamp = validCalendarDate(start);
  const endTimestamp = validCalendarDate(end);
  if (startTimestamp === null || endTimestamp === null) {
    return { valid: false, hasDateFilter: false, error: "malformed", start: "", end: "" };
  }

  // The booking flow rejects end <= start; date-only values use the same ordering.
  if (endTimestamp <= startTimestamp) {
    return { valid: false, hasDateFilter: false, error: "endBeforeStart", start, end };
  }

  const today = dateInTimezone(now, timeZone);
  const todayTimestamp = validCalendarDate(today);
  if (todayTimestamp === null) {
    return { valid: false, hasDateFilter: false, error: "timezoneInvalid", start, end };
  }
  if (startTimestamp < todayTimestamp) {
    return { valid: false, hasDateFilter: false, error: "startInPast", start, end };
  }

  const durationDays = (endTimestamp - startTimestamp) / DAY_MS;
  if (durationDays > RENTAL_MAX_DURATION_DAYS) {
    return { valid: false, hasDateFilter: false, error: "rangeTooLong", start, end };
  }

  const daysAhead = (startTimestamp - todayTimestamp) / DAY_MS;
  if (daysAhead > SEARCH_MAX_DAYS_AHEAD) {
    return { valid: false, hasDateFilter: false, error: "tooFarAhead", start, end };
  }

  return { valid: true, hasDateFilter: true, start, end };
}

export function normalizeRentalSearchText(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function scalarParam(params, key) {
  const value = params && typeof params === "object" ? params[key] : undefined;
  return typeof value === "string" ? value : null;
}

export function parseRentalSearchParams(params = {}) {
  const source = params && typeof params === "object" && !Array.isArray(params) ? params : {};
  const startValue = scalarParam(source, "start");
  const endValue = scalarParam(source, "end");
  const hasStartParam = Object.prototype.hasOwnProperty.call(source, "start");
  const hasEndParam = Object.prototype.hasOwnProperty.call(source, "end");
  const start = startValue === null && hasStartParam ? "!invalid!" : startValue || "";
  const end = endValue === null && hasEndParam ? "!invalid!" : endValue || "";
  const rawPage = scalarParam(source, "page");
  const pageNumber = rawPage && /^\d{1,3}$/.test(rawPage) ? Number(rawPage) : 1;
  const rawTransmission = scalarParam(source, "transmission")?.toLowerCase();
  const rawSeats = scalarParam(source, "seats");

  return {
    city: (scalarParam(source, "city") || "").slice(0, 120),
    start: start.slice(0, 32),
    end: end.slice(0, 32),
    category: (scalarParam(source, "category") || "").slice(0, 120),
    make: (scalarParam(source, "make") || "").slice(0, 120),
    transmission: rawTransmission === "automatic" || rawTransmission === "manual" ? rawTransmission : "",
    seats: rawSeats && ["4", "5", "7"].includes(rawSeats) ? Number(rawSeats) : null,
    q: (scalarParam(source, "q") || "").slice(0, 80),
    page: Number.isInteger(pageNumber) && pageNumber >= 1 && pageNumber <= 2 ? pageNumber : 1,
  };
}

export function serializeRentalSearchParams(params = {}, page) {
  const source = params && typeof params === "object" ? params : {};
  const pageValue = page ?? source.page ?? 1;
  const values = parseRentalSearchParams({
    ...source,
    seats: source.seats == null ? "" : String(source.seats),
    page: String(pageValue),
  });
  const query = new URLSearchParams();
  for (const key of ["city", "start", "end", "category", "make", "transmission", "seats", "q"]) {
    const value = values[key];
    if (value !== "" && value !== null && value !== undefined) query.set(key, String(value));
  }
  if (values.page > 1) query.set("page", String(values.page));
  return query.toString();
}

