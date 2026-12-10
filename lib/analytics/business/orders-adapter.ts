import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addCurrencyAmount,
  buildHourBuckets,
  createEmptyDailySeries,
  fetchAllRows,
  getDateKeyInTimezone,
  getHourInTimezone,
  mergeCurrencyComparisons,
  type AnalyticsDateWindows,
} from "./shared";
import type { OrdersAnalyticsData, RankedMetricItem } from "./types";

interface OrderRow {
  id: string;
  currency: string | null;
  total_amount: number | string | null;
  status: string | null;
  payment_status: string | null;
  fulfilment_type: string | null;
  items: unknown;
  status_history: unknown;
  created_at: string;
}

interface ParsedOrderItem {
  id: string;
  name: string;
  quantity: number;
  lineTotal: number;
}

interface StatusHistoryEntry {
  status?: string;
  at?: string;
}

function parseOrderItems(raw: unknown): ParsedOrderItem[] {
  if (!Array.isArray(raw)) return [];
  const parsed: ParsedOrderItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const name =
      typeof item.name === "string" && item.name.trim()
        ? item.name.trim()
        : typeof item.title === "string" && item.title.trim()
          ? item.title.trim()
          : null;
    if (!name) continue;

    const rawQty = Number(item.quantity ?? item.qty ?? 1);
    const quantity = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;

    const rawTotal = Number(item.line_total ?? item.total_amount ?? item.subtotal);
    const rawUnitPrice = Number(item.unit_price ?? item.price);
    const lineTotal = Number.isFinite(rawTotal)
      ? Math.max(0, rawTotal)
      : Number.isFinite(rawUnitPrice)
        ? Math.max(0, rawUnitPrice * quantity)
        : 0;

    const id =
      typeof item.menu_item_id === "string"
        ? item.menu_item_id
        : typeof item.id === "string"
          ? item.id
          : name.toLowerCase();

    parsed.push({ id, name, quantity, lineTotal });
  }

  return parsed;
}

function extractPrepMinutes(rawHistory: unknown): number | null {
  if (!Array.isArray(rawHistory) || rawHistory.length < 2) return null;

  let startMs: number | null = null;
  let readyMs: number | null = null;

  for (const entry of rawHistory) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as StatusHistoryEntry;
    if (!row.status || !row.at) continue;
    const ts = Date.parse(row.at);
    if (!Number.isFinite(ts)) continue;

    if ((row.status === "accepted" || row.status === "preparing") && startMs === null) {
      startMs = ts;
    }
    if ((row.status === "ready" || row.status === "completed") && startMs !== null && ts >= startMs) {
      readyMs = ts;
      break;
    }
  }

  if (startMs === null || readyMs === null) return null;
  const minutes = (readyMs - startMs) / 60_000;
  // Ignore extreme outliers (> 24h) caused by stale manual status closes
  if (minutes < 0 || minutes > 1440) return null;
  return minutes;
}

export async function loadOrdersAnalytics(
  admin: SupabaseClient,
  params: {
    businessId: string;
    organizerId: string;
    windows: AnalyticsDateWindows;
    locale: string;
  }
): Promise<OrdersAnalyticsData> {
  const { businessId, organizerId, windows, locale } = params;

  const rows = await fetchAllRows<OrderRow>((from, to) =>
    admin
      .from("orders")
      .select(
        "id, currency, total_amount, status, payment_status, fulfilment_type, items, status_history, created_at"
      )
      .eq("organizer_id", organizerId)
      .eq("business_id", businessId)
      .gte("created_at", windows.previousFromIso)
      .lte("created_at", windows.currentToIso)
      .order("created_at", { ascending: true })
      .range(from, to)
  );

  const dailySeries = createEmptyDailySeries(windows.currentDateKeys, locale);
  const dailyByKey = new Map(dailySeries.map((d) => [d.dateKey, d]));

  const currentSalesMap: Record<string, number> = {};
  const previousSalesMap: Record<string, number> = {};
  const currentPaidCountsByCurrency: Record<string, number> = {};
  const previousPaidCountsByCurrency: Record<string, number> = {};

  let paidOrdersCount = 0;
  let previousPaidOrdersCount = 0;
  let totalOrdersCount = 0;
  let previousTotalOrdersCount = 0;
  let cancellationsCount = 0;
  let previousCancellationsCount = 0;

  let hasAnyDelivery = false;
  let deliveryCompletedCount = 0;
  let previousDeliveryCompletedCount = 0;
  let deliveryFailedCount = 0;
  let previousDeliveryFailedCount = 0;

  const hourCounts = new Map<number, number>();
  const dishStats = new Map<
    string,
    { id: string; name: string; count: number; amountsByCurrency: Record<string, number> }
  >();

  let prepSumMinutes = 0;
  let prepTimeSampleCount = 0;

  const currentFromMs = windows.currentFrom.getTime();
  const currentToMs = windows.currentTo.getTime();
  const previousFromMs = windows.previousFrom.getTime();

  for (const row of rows) {
    const createdMs = Date.parse(row.created_at);
    if (!Number.isFinite(createdMs)) continue;

    const isCurrent = createdMs >= currentFromMs && createdMs <= currentToMs;
    const isPrevious = createdMs >= previousFromMs && createdMs < currentFromMs;
    if (!isCurrent && !isPrevious) continue;

    const status = (row.status || "").toLowerCase();
    const paymentStatus = (row.payment_status || "").toLowerCase();
    const fulfilmentType = (row.fulfilment_type || "").toLowerCase();
    const currency = (row.currency || "USD").trim().toUpperCase() || "USD";
    const totalAmount = Number(row.total_amount ?? 0);

    const isCancelled = status === "cancelled";
    const isPaidNet = paymentStatus === "paid" && !isCancelled;

    if (fulfilmentType === "delivery") {
      hasAnyDelivery = true;
    }

    if (isCurrent) {
      totalOrdersCount += 1;
      if (isCancelled) {
        cancellationsCount += 1;
      } else {
        const hour = getHourInTimezone(row.created_at, windows.timezone);
        if (hour !== null) {
          hourCounts.set(hour, (hourCounts.get(hour) ?? 0) + 1);
        }

        const prepMinutes = extractPrepMinutes(row.status_history);
        if (prepMinutes !== null) {
          prepSumMinutes += prepMinutes;
          prepTimeSampleCount += 1;
        }
      }

      if (fulfilmentType === "delivery") {
        if (status === "completed") deliveryCompletedCount += 1;
        if (status === "cancelled") deliveryFailedCount += 1;
      }

      const dateKey = getDateKeyInTimezone(row.created_at, windows.timezone);
      const dayBucket = dailyByKey.get(dateKey);

      if (isPaidNet && Number.isFinite(totalAmount)) {
        paidOrdersCount += 1;
        addCurrencyAmount(currentSalesMap, currency, totalAmount);
        currentPaidCountsByCurrency[currency] = (currentPaidCountsByCurrency[currency] ?? 0) + 1;
        if (dayBucket) {
          dayBucket.count += 1;
          addCurrencyAmount(dayBucket.amountsByCurrency, currency, totalAmount);
        }
      } else if (!isCancelled && dayBucket) {
        dayBucket.count += 1;
      }

      if (!isCancelled) {
        const items = parseOrderItems(row.items);
        for (const item of items) {
          const existing = dishStats.get(item.id) ?? {
            id: item.id,
            name: item.name,
            count: 0,
            amountsByCurrency: {},
          };
          existing.count += item.quantity;
          if (isPaidNet && item.lineTotal > 0) {
            addCurrencyAmount(existing.amountsByCurrency, currency, item.lineTotal);
          }
          dishStats.set(item.id, existing);
        }
      }
    } else if (isPrevious) {
      previousTotalOrdersCount += 1;
      if (isCancelled) previousCancellationsCount += 1;

      if (fulfilmentType === "delivery") {
        if (status === "completed") previousDeliveryCompletedCount += 1;
        if (status === "cancelled") previousDeliveryFailedCount += 1;
      }

      if (isPaidNet && Number.isFinite(totalAmount)) {
        previousPaidOrdersCount += 1;
        addCurrencyAmount(previousSalesMap, currency, totalAmount);
        previousPaidCountsByCurrency[currency] = (previousPaidCountsByCurrency[currency] ?? 0) + 1;
      }
    }
  }

  const currentAverageMap: Record<string, number> = {};
  const previousAverageMap: Record<string, number> = {};
  for (const [currency, total] of Object.entries(currentSalesMap)) {
    const count = currentPaidCountsByCurrency[currency] ?? 0;
    if (count > 0) currentAverageMap[currency] = total / count;
  }
  for (const [currency, total] of Object.entries(previousSalesMap)) {
    const count = previousPaidCountsByCurrency[currency] ?? 0;
    if (count > 0) previousAverageMap[currency] = total / count;
  }

  const bestDishes: RankedMetricItem[] = Array.from(dishStats.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    salesByCurrency: mergeCurrencyComparisons(currentSalesMap, previousSalesMap),
    averageOrderByCurrency: mergeCurrencyComparisons(currentAverageMap, previousAverageMap),
    paidOrdersCount,
    previousPaidOrdersCount,
    totalOrdersCount,
    previousTotalOrdersCount,
    cancellationsCount,
    previousCancellationsCount,
    dailySeries,
    busiestHours: buildHourBuckets(hourCounts),
    bestDishes,
    prepTimeMinutes:
      prepTimeSampleCount > 0 ? Math.round(prepSumMinutes / prepTimeSampleCount) : null,
    prepTimeSampleCount,
    delivery: hasAnyDelivery
      ? {
          completedCount: deliveryCompletedCount,
          previousCompletedCount: previousDeliveryCompletedCount,
          failedCount: deliveryFailedCount,
          previousFailedCount: previousDeliveryFailedCount,
        }
      : undefined,
  };
}
