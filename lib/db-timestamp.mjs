/**
 * Helpers for interpreting timestamps coming from Postgres/PostgREST.
 *
 * PostgREST returns `timestamp without time zone` columns as bare ISO strings
 * with no `Z` or offset, even though the stored values are UTC. Browsers then
 * parse them as local time. Use parseDbTimestamp() to force UTC interpretation.
 */

// Trailing timezone offset: +hh, +hhmm, or +hh:mm (and "-" variants).
const OFFSET_RE = /([+-])(\d{2})(?::?(\d{2}))?$/;
const TRAILING_Z_RE = /[zZ]$/;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseDbTimestamp(value) {
  let raw;
  try {
    raw = String(value == null ? "" : value).trim();
  } catch {
    return new Date(NaN);
  }
  if (raw === "") return new Date(NaN);

  // Date-only values are parsed as UTC midnight by the JS spec; do not append "Z".
  if (DATE_ONLY_RE.test(raw)) {
    return new Date(raw);
  }

  const hasZ = TRAILING_Z_RE.test(raw);
  // Only treat +/-hh[:mm] / +/-hhmm / +/-hh as a timezone offset when the
  // string has a time component (":"). This avoids misreading a bare date's
  // day ("2026-12-07") as a UTC offset.
  const offsetMatch = !hasZ && raw.includes(":") ? raw.match(OFFSET_RE) : null;
  const hasTimezone = hasZ || Boolean(offsetMatch);

  // Normalize a space separator to "T" for both branches so Date parsing is
  // consistent regardless of how PostgREST serialized the value.
  let normalized = raw.includes(" ") ? raw.replace(" ", "T") : raw;

  if (hasTimezone) {
    if (offsetMatch) {
      const sign = offsetMatch[1];
      const hours = offsetMatch[2];
      const minutes = offsetMatch[3] ?? "00";
      // Normalize short/compact offsets (+00, +0000) to +00:00 for reliable JS parsing.
      normalized = normalized.slice(0, -offsetMatch[0].length) + `${sign}${hours}:${minutes}`;
    }
    return new Date(normalized);
  }

  return new Date(normalized + "Z");
}
