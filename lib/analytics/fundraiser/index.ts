import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addCurrencyAmount,
  createEmptyDailySeries,
  fetchAllRows,
  getDateKeyInTimezone,
  mergeCurrencyComparisons,
  resolveAnalyticsWindows,
} from "@/lib/analytics/business/shared";
import type {
  AnalyticsPeriodDays,
  CurrencyComparison,
  DailyMetricPoint,
  RankedMetricItem,
} from "@/lib/analytics/business/types";
import {
  COUNTED_DONATION_STATUSES,
  isAnonymousDonation,
  type FundraiserDonationRow,
} from "@/lib/fundraiser-dashboard";

export interface FundraiserAnalyticsData {
  fundraiserId: string;
  fundraiserTitle: string;
  periodDays: AnalyticsPeriodDays;
  timezone: string;
  currentStartDateKey: string;
  currentEndDateKey: string;
  raisedByCurrency: CurrencyComparison[];
  averageGiftByCurrency: CurrencyComparison[];
  giftsCount: number;
  previousGiftsCount: number;
  distinctDonorsCount: number;
  previousDistinctDonorsCount: number;
  anonymousGiftsCount: number;
  dailySeries: DailyMetricPoint[];
  topDonors: Array<RankedMetricItem & { isAnonymous: boolean }>;
}

function getDonorIdentityKey(row: FundraiserDonationRow): {
  key: string;
  displayName: string;
  isAnonymous: boolean;
} {
  // Privacy rule: anonymous donations NEVER share identity or merge with named donors.
  if (isAnonymousDonation(row)) {
    return {
      key: `anon:${row.id}`,
      displayName: "Anonymous",
      isAnonymous: true,
    };
  }

  const name = (row.donor_name ?? "").trim();
  const email = (row.donor_email ?? "").trim().toLowerCase();
  const userId = (row.user_id ?? "").trim();

  if (userId) {
    return { key: `user:${userId}`, displayName: name, isAnonymous: false };
  }
  if (email) {
    return { key: `email:${email}`, displayName: name, isAnonymous: false };
  }
  return { key: `name:${name.toLowerCase()}`, displayName: name, isAnonymous: false };
}

export async function loadFundraiserAnalyticsData(
  admin: SupabaseClient,
  params: {
    fundraiserId: string;
    fundraiserTitle: string;
    periodDays: AnalyticsPeriodDays;
    timezone: string;
    locale: string;
  }
): Promise<FundraiserAnalyticsData> {
  const { fundraiserId, fundraiserTitle, periodDays, timezone, locale } = params;
  const windows = resolveAnalyticsWindows(periodDays, timezone);

  const rows = await fetchAllRows<FundraiserDonationRow>((from, to) =>
    admin
      .from("donations")
      .select("id, donor_name, donor_email, user_id, amount, currency, status, created_at")
      .eq("fundraiser_id", fundraiserId)
      .in("status", [...COUNTED_DONATION_STATUSES])
      .gte("created_at", windows.previousFromIso)
      .lte("created_at", windows.currentToIso)
      .order("created_at", { ascending: true })
      .range(from, to)
  );

  const dailySeries = createEmptyDailySeries(windows.currentDateKeys, locale);
  const dailyByKey = new Map(dailySeries.map((d) => [d.dateKey, d]));

  const currentRaised: Record<string, number> = {};
  const previousRaised: Record<string, number> = {};
  const currentCountsByCurrency: Record<string, number> = {};
  const previousCountsByCurrency: Record<string, number> = {};

  let giftsCount = 0;
  let previousGiftsCount = 0;
  let anonymousGiftsCount = 0;
  const currentDonorKeys = new Set<string>();
  const previousDonorKeys = new Set<string>();
  const donorAgg = new Map<
    string,
    {
      id: string;
      name: string;
      isAnonymous: boolean;
      count: number;
      amountsByCurrency: Record<string, number>;
    }
  >();

  const currentFromMs = windows.currentFrom.getTime();
  const currentToMs = windows.currentTo.getTime();
  const previousFromMs = windows.previousFrom.getTime();

  for (const row of rows) {
    if (!row.created_at) continue;
    const ms = Date.parse(row.created_at);
    if (!Number.isFinite(ms)) continue;

    const amount = Number(row.amount ?? 0);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const currency = (row.currency || "USD").trim().toUpperCase() || "USD";
    const identity = getDonorIdentityKey(row);

    if (ms >= currentFromMs && ms <= currentToMs) {
      giftsCount += 1;
      if (identity.isAnonymous) anonymousGiftsCount += 1;
      currentDonorKeys.add(identity.key);
      addCurrencyAmount(currentRaised, currency, amount);
      currentCountsByCurrency[currency] = (currentCountsByCurrency[currency] ?? 0) + 1;

      const dateKey = getDateKeyInTimezone(row.created_at, windows.timezone);
      const dayBucket = dailyByKey.get(dateKey);
      if (dayBucket) {
        dayBucket.count += 1;
        addCurrencyAmount(dayBucket.amountsByCurrency, currency, amount);
      }

      const existing = donorAgg.get(identity.key) ?? {
        id: identity.key,
        name: identity.displayName,
        isAnonymous: identity.isAnonymous,
        count: 0,
        amountsByCurrency: {},
      };
      existing.count += 1;
      addCurrencyAmount(existing.amountsByCurrency, currency, amount);
      donorAgg.set(identity.key, existing);
    } else if (ms >= previousFromMs && ms < currentFromMs) {
      previousGiftsCount += 1;
      previousDonorKeys.add(identity.key);
      addCurrencyAmount(previousRaised, currency, amount);
      previousCountsByCurrency[currency] = (previousCountsByCurrency[currency] ?? 0) + 1;
    }
  }

  const currentAvg: Record<string, number> = {};
  const previousAvg: Record<string, number> = {};
  for (const [cur, total] of Object.entries(currentRaised)) {
    const c = currentCountsByCurrency[cur] ?? 0;
    if (c > 0) currentAvg[cur] = total / c;
  }
  for (const [cur, total] of Object.entries(previousRaised)) {
    const c = previousCountsByCurrency[cur] ?? 0;
    if (c > 0) previousAvg[cur] = total / c;
  }

  const topDonors = Array.from(donorAgg.values())
    .sort((a, b) => {
      const sumA = Object.values(a.amountsByCurrency).reduce((s, v) => s + v, 0);
      const sumB = Object.values(b.amountsByCurrency).reduce((s, v) => s + v, 0);
      return b.count - a.count || sumB - sumA;
    })
    .slice(0, 10);

  return {
    fundraiserId,
    fundraiserTitle,
    periodDays,
    timezone: windows.timezone,
    currentStartDateKey: windows.currentStartDateKey,
    currentEndDateKey: windows.currentEndDateKey,
    raisedByCurrency: mergeCurrencyComparisons(currentRaised, previousRaised),
    averageGiftByCurrency: mergeCurrencyComparisons(currentAvg, previousAvg),
    giftsCount,
    previousGiftsCount,
    distinctDonorsCount: currentDonorKeys.size,
    previousDistinctDonorsCount: previousDonorKeys.size,
    anonymousGiftsCount,
    dailySeries,
    topDonors,
  };
}
