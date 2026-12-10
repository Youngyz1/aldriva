import {
  DEFAULT_SITE_TIMEZONE,
  getEndOfTodayInTimezone,
  getStartOfTodayInTimezone,
  resolveSiteTimezone,
} from "@/lib/date-timezone";
import { currencyExponent } from "@/lib/pos/money";
import type {
  AnalyticsPeriodDays,
  CurrencyComparison,
  DailyMetricPoint,
  HourBucket,
  WeekdayBucket,
} from "./types";

const PAGE_SIZE = 1000;

export function parseAnalyticsPeriodDays(raw: unknown): AnalyticsPeriodDays {
  if (raw === "today" || raw === "1" || raw === 1) return 1;
  if (raw === "7" || raw === "7d" || raw === 7) return 7;
  if (raw === "90" || raw === "90d" || raw === 90) return 90;
  return 30;
}

export interface AnalyticsDateWindows {
  periodDays: AnalyticsPeriodDays;
  timezone: string;
  currentFrom: Date;
  currentTo: Date;
  currentFromIso: string;
  currentToIso: string;
  currentStartDateKey: string;
  currentEndDateKey: string;
  currentDateKeys: string[];
  previousFrom: Date;
  previousTo: Date;
  previousFromIso: string;
  previousToIso: string;
  previousStartDateKey: string;
  previousEndDateKey: string;
}

export function getDateKeyInTimezone(
  input: Date | string,
  timezone: string = DEFAULT_SITE_TIMEZONE
): string {
  const date = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return "";
  const tz = resolveSiteTimezone(timezone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function getHourInTimezone(
  input: Date | string,
  timezone: string = DEFAULT_SITE_TIMEZONE
): number | null {
  const date = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return null;
  const tz = resolveSiteTimezone(timezone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const rawHour = Number(parts.find((p) => p.type === "hour")?.value);
  if (!Number.isFinite(rawHour)) return null;
  return rawHour === 24 ? 0 : rawHour;
}

export function getWeekdayFromDateKey(dateKey: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const d = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.getUTCDay();
}

export function formatDateKeyShort(
  dateKey: string,
  locale: string = "en"
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const d = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateKey;
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).format(d);
}

export function resolveAnalyticsWindows(
  periodDays: AnalyticsPeriodDays,
  timezone: string = DEFAULT_SITE_TIMEZONE,
  now: Date = new Date()
): AnalyticsDateWindows {
  const tz = resolveSiteTimezone(timezone);
  const startOfToday = getStartOfTodayInTimezone(tz, now);
  const endOfToday = getEndOfTodayInTimezone(tz, now);

  const currentFrom = new Date(startOfToday.getTime() - (periodDays - 1) * 86_400_000);
  const previousTo = new Date(currentFrom.getTime() - 1);
  const previousFrom = new Date(currentFrom.getTime() - periodDays * 86_400_000);

  const currentDateKeys: string[] = [];
  for (let i = periodDays - 1; i >= 0; i -= 1) {
    const sample = new Date(startOfToday.getTime() - i * 86_400_000 + 43_200_000);
    currentDateKeys.push(getDateKeyInTimezone(sample, tz));
  }

  const previousStartDateKey = getDateKeyInTimezone(
    new Date(previousFrom.getTime() + 43_200_000),
    tz
  );
  const previousEndDateKey = getDateKeyInTimezone(
    new Date(previousTo.getTime() - 43_200_000),
    tz
  );

  return {
    periodDays,
    timezone: tz,
    currentFrom,
    currentTo: endOfToday,
    currentFromIso: currentFrom.toISOString(),
    currentToIso: endOfToday.toISOString(),
    currentStartDateKey: currentDateKeys[0] ?? getDateKeyInTimezone(currentFrom, tz),
    currentEndDateKey:
      currentDateKeys[currentDateKeys.length - 1] ?? getDateKeyInTimezone(endOfToday, tz),
    currentDateKeys,
    previousFrom,
    previousTo,
    previousFromIso: previousFrom.toISOString(),
    previousToIso: previousTo.toISOString(),
    previousStartDateKey,
    previousEndDateKey,
  };
}

export function computeDeltaPercent(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0 || current <= 0) {
    return null;
  }
  return Math.round(((current - previous) / previous) * 100);
}

export function addCurrencyAmount(
  map: Record<string, number>,
  currency: string | null | undefined,
  amount: number
): void {
  if (!Number.isFinite(amount)) return;
  const code = (currency || "USD").trim().toUpperCase() || "USD";
  map[code] = (map[code] ?? 0) + amount;
}

export function mergeCurrencyComparisons(
  currentMap: Record<string, number>,
  previousMap: Record<string, number>
): CurrencyComparison[] {
  const codes = new Set([...Object.keys(currentMap), ...Object.keys(previousMap)]);
  return Array.from(codes)
    .sort()
    .map((currency) => {
      const current = currentMap[currency] ?? 0;
      const previous = previousMap[currency] ?? 0;
      return {
        currency,
        current,
        previous,
        deltaPercent: computeDeltaPercent(current, previous),
      };
    });
}

export function minorToMajorAmount(
  minor: bigint | number | string | null | undefined,
  currency: string | null | undefined
): number {
  if (minor === null || minor === undefined) return 0;
  const numeric = typeof minor === "bigint" ? Number(minor) : Number(minor);
  if (!Number.isFinite(numeric)) return 0;
  const code = (currency || "USD").trim().toUpperCase();
  let exp: number = 2;
  try {
    exp = currencyExponent(code);
  } catch {
    exp = 2;
  }
  return numeric / Math.pow(10, exp);
}

export function createEmptyDailySeries(
  dateKeys: string[],
  locale: string = "en"
): DailyMetricPoint[] {
  return dateKeys.map((dateKey) => ({
    dateKey,
    label: formatDateKeyShort(dateKey, locale),
    count: 0,
    amountsByCurrency: {},
  }));
}

/**
 * Aggregates daily points by weekday (Mon..Sun) for 30-day and 90-day views.
 */
export function bucketDailySeriesByWeekday(
  series: DailyMetricPoint[],
  locale: string = "en"
): DailyMetricPoint[] {
  const order = [1, 2, 3, 4, 5, 6, 0]; // Mon..Sun
  const baseSunday = new Date(Date.UTC(2026, 0, 4, 12, 0, 0));
  const fmt = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    timeZone: "UTC",
    weekday: "short",
  });

  const buckets = new Map<number, DailyMetricPoint>();
  for (const w of order) {
    const sample = new Date(baseSunday.getTime() + w * 86_400_000);
    buckets.set(w, {
      dateKey: `weekday-${w}`,
      label: fmt.format(sample),
      count: 0,
      amountsByCurrency: {},
    });
  }

  for (const pt of series) {
    const w = getWeekdayFromDateKey(pt.dateKey);
    if (w === null) continue;
    const bucket = buckets.get(w);
    if (!bucket) continue;
    bucket.count += pt.count;
    for (const [cur, amt] of Object.entries(pt.amountsByCurrency)) {
      addCurrencyAmount(bucket.amountsByCurrency, cur, amt);
    }
  }

  return order.map((w) => buckets.get(w)!);
}

export function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

export function buildHourBuckets(counts: Map<number, number>): HourBucket[] {
  return Array.from(counts.entries())
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([hour, count]) => ({
      hour,
      label: formatHourLabel(hour),
      count,
    }));
}

export function buildWeekdayBuckets(
  counts: Map<number, number>,
  locale: string = "en"
): WeekdayBucket[] {
  const baseSunday = new Date(Date.UTC(2026, 0, 4, 12, 0, 0));
  const fmt = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    timeZone: "UTC",
    weekday: "short",
  });

  return Array.from(counts.entries())
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([weekday, count]) => {
      const sample = new Date(baseSunday.getTime() + weekday * 86_400_000);
      return {
        weekday,
        label: fmt.format(sample),
        count,
      };
    });
}

/**
 * Fetches every matching row using paginated .range() calls so totals never
 * silently truncate at PostgREST's 1,000-row default limit.
 */
export async function fetchAllRows<T>(
  queryPage: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await queryPage(offset, offset + PAGE_SIZE - 1);
    if (error || !data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return rows;
}
