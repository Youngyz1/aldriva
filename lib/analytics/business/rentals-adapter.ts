import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addCurrencyAmount,
  createEmptyDailySeries,
  fetchAllRows,
  getDateKeyInTimezone,
  mergeCurrencyComparisons,
  type AnalyticsDateWindows,
} from "./shared";
import type { RankedMetricItem, RentalsAnalyticsData } from "./types";

interface VehicleRow {
  id: string;
  make: string;
  model: string;
  year: number;
  license_plate: string;
  is_active: boolean;
}

interface RentalBookingRow {
  id: string;
  vehicle_id: string | null;
  status: string | null;
  starts_at: string;
  ends_at: string;
  rental_amount: number | string | null;
  snapshot_currency: string | null;
  created_at: string;
}

interface RentalPaymentRow {
  booking_id: string;
  kind: string | null;
  amount: number | string | null;
  currency: string | null;
  direction: string | null;
  applied: boolean | null;
  created_at: string;
}

export async function loadRentalsAnalytics(
  admin: SupabaseClient,
  params: {
    businessId: string;
    organizerId: string;
    windows: AnalyticsDateWindows;
    locale: string;
  }
): Promise<RentalsAnalyticsData> {
  const { businessId, organizerId, windows, locale } = params;

  const [vehicles, bookings, payments] = await Promise.all([
    fetchAllRows<VehicleRow>((from, to) =>
      admin
        .from("vehicles")
        .select("id, make, model, year, license_plate, is_active")
        .eq("business_id", businessId)
        .order("make", { ascending: true })
        .range(from, to)
    ),
    fetchAllRows<RentalBookingRow>((from, to) =>
      admin
        .from("rental_bookings")
        .select(
          "id, vehicle_id, status, starts_at, ends_at, rental_amount, snapshot_currency, created_at"
        )
        .eq("business_id", businessId)
        .order("created_at", { ascending: true })
        .range(from, to)
    ),
    fetchAllRows<RentalPaymentRow>((from, to) =>
      admin
        .from("rental_payments")
        .select("booking_id, kind, amount, currency, direction, applied, created_at")
        .eq("organizer_id", organizerId)
        .eq("applied", true)
        .order("created_at", { ascending: true })
        .range(from, to)
    ),
  ]);

  const bookingIds = new Set(bookings.map((b) => b.id));
  const dailySeries = createEmptyDailySeries(windows.currentDateKeys, locale);
  const dailyByKey = new Map(dailySeries.map((d) => [d.dateKey, d]));

  const currentEarned: Record<string, number> = {};
  const previousEarned: Record<string, number> = {};
  const netPaidByBooking = new Map<string, number>();

  const currentFromMs = windows.currentFrom.getTime();
  const currentToMs = windows.currentTo.getTime();
  const previousFromMs = windows.previousFrom.getTime();

  for (const p of payments) {
    if (!bookingIds.has(p.booking_id) || p.applied === false) continue;
    const rawAmount = Number(p.amount ?? 0);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) continue;

    const isDebit = p.direction === "debit" || p.kind === "refund";
    const signed = isDebit ? -rawAmount : rawAmount;
    const currency = (p.currency || "USD").trim().toUpperCase() || "USD";

    netPaidByBooking.set(
      p.booking_id,
      (netPaidByBooking.get(p.booking_id) ?? 0) + signed
    );

    const createdMs = Date.parse(p.created_at);
    if (!Number.isFinite(createdMs)) continue;

    if (createdMs >= currentFromMs && createdMs <= currentToMs) {
      addCurrencyAmount(currentEarned, currency, signed);
      const dateKey = getDateKeyInTimezone(p.created_at, windows.timezone);
      const dayBucket = dailyByKey.get(dateKey);
      if (dayBucket) {
        addCurrencyAmount(dayBucket.amountsByCurrency, currency, signed);
      }
    } else if (createdMs >= previousFromMs && createdMs < currentFromMs) {
      addCurrencyAmount(previousEarned, currency, signed);
    }
  }

  let bookingsCount = 0;
  let previousBookingsCount = 0;
  let activeInPeriodCount = 0;
  let pickupsCount = 0;
  let returnsCount = 0;
  const unpaidMap: Record<string, { amount: number; count: number }> = {};
  const vehicleUsageCounts = new Map<string, number>();

  for (const v of vehicles) {
    if (v.is_active) {
      vehicleUsageCounts.set(v.id, 0);
    }
  }

  for (const b of bookings) {
    const status = (b.status || "").toLowerCase();
    const isCancelledOrDropped = ["cancelled", "expired", "no_show"].includes(status);
    const startMs = Date.parse(b.starts_at);
    const endMs = Date.parse(b.ends_at);

    // Count active/confirmed/completed bookings overlapping the period (matches Vehicle usage)
    if (!isCancelledOrDropped && Number.isFinite(startMs) && Number.isFinite(endMs)) {
      if (startMs <= currentToMs && endMs >= currentFromMs) {
        activeInPeriodCount += 1;
        bookingsCount += 1;
        if (b.vehicle_id) {
          vehicleUsageCounts.set(b.vehicle_id, (vehicleUsageCounts.get(b.vehicle_id) ?? 0) + 1);
        }
      } else if (startMs < currentFromMs && endMs >= previousFromMs) {
        previousBookingsCount += 1;
      }

      if (startMs >= currentFromMs && startMs <= currentToMs) {
        pickupsCount += 1;
      }
      if (endMs >= currentFromMs && endMs <= currentToMs) {
        returnsCount += 1;
      }
    }

    const createdMs = Date.parse(b.created_at);
    if (!isCancelledOrDropped && Number.isFinite(createdMs) && createdMs >= currentFromMs && createdMs <= currentToMs) {
      const dateKey = getDateKeyInTimezone(b.created_at, windows.timezone);
      const dayBucket = dailyByKey.get(dateKey);
      if (dayBucket) dayBucket.count += 1;
    }

    // Unpaid balances across active/open/completed non-cancelled bookings
    if (!isCancelledOrDropped) {
      const rentalAmount = Number(b.rental_amount ?? 0);
      const netPaid = netPaidByBooking.get(b.id) ?? 0;
      const balance = Math.max(0, rentalAmount - netPaid);
      if (balance > 0.009) {
        const currency = (b.snapshot_currency || "USD").trim().toUpperCase() || "USD";
        const cur = unpaidMap[currency] ?? { amount: 0, count: 0 };
        cur.amount += balance;
        cur.count += 1;
        unpaidMap[currency] = cur;
      }
    }
  }

  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const vehicleUsage: RankedMetricItem[] = Array.from(vehicleUsageCounts.entries())
    .map(([vehicleId, count]) => {
      const v = vehicleById.get(vehicleId);
      return {
        id: vehicleId,
        name: v ? `${v.year} ${v.make} ${v.model}` : vehicleId,
        subtitle: v?.license_plate,
        count,
      };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 10);

  const unpaidByCurrency = Object.entries(unpaidMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, info]) => ({
      currency,
      amount: Math.round(info.amount * 100) / 100,
      bookingCount: info.count,
    }));

  return {
    earnedByCurrency: mergeCurrencyComparisons(currentEarned, previousEarned),
    bookingsCount,
    previousBookingsCount,
    activeInPeriodCount,
    pickupsCount,
    returnsCount,
    unpaidByCurrency,
    dailySeries,
    vehicleUsage,
  };
}
