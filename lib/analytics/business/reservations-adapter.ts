import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildHourBuckets,
  buildWeekdayBuckets,
  createEmptyDailySeries,
  fetchAllRows,
  getWeekdayFromDateKey,
  type AnalyticsDateWindows,
} from "./shared";
import type { ReservationsAnalyticsData } from "./types";

interface ReservationRow {
  id: string;
  booking_type: string | null;
  status: string | null;
  reservation_date: string | null;
  reservation_time: string | null;
}

function parseHourFromTime(timeStr: string | null): number | null {
  if (!timeStr) return null;
  const match = /^(\d{1,2}):\d{2}/.exec(timeStr.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return null;
  return hour;
}

export async function loadReservationsAnalytics(
  admin: SupabaseClient,
  params: {
    businessId: string;
    windows: AnalyticsDateWindows;
    locale: string;
  }
): Promise<ReservationsAnalyticsData> {
  const { businessId, windows, locale } = params;

  const rows = await fetchAllRows<ReservationRow>((from, to) =>
    admin
      .from("reservations")
      .select("id, booking_type, status, reservation_date, reservation_time")
      .eq("business_id", businessId)
      .gte("reservation_date", windows.previousStartDateKey)
      .lte("reservation_date", windows.currentEndDateKey)
      .order("reservation_date", { ascending: true })
      .range(from, to)
  );

  const dailySeries = createEmptyDailySeries(windows.currentDateKeys, locale);
  const dailyByKey = new Map(dailySeries.map((d) => [d.dateKey, d]));

  const weekdayCounts = new Map<number, number>();
  const hourCounts = new Map<number, number>();

  let totalBookings = 0;
  let previousTotalBookings = 0;
  let completedBookings = 0;
  let previousCompletedBookings = 0;
  let noShowsCount = 0;
  let previousNoShowsCount = 0;
  let cancellationsCount = 0;
  let previousCancellationsCount = 0;
  let tableBookingsCount = 0;
  let appointmentBookingsCount = 0;

  for (const row of rows) {
    const dateKey = row.reservation_date || "";
    if (!dateKey) continue;

    const isCurrent =
      dateKey >= windows.currentStartDateKey && dateKey <= windows.currentEndDateKey;
    const isPrevious =
      dateKey >= windows.previousStartDateKey && dateKey < windows.currentStartDateKey;
    if (!isCurrent && !isPrevious) continue;

    const status = (row.status || "").toLowerCase();
    const bookingType = (row.booking_type || "").toLowerCase();
    const isCancelled = status === "cancelled";
    const isNoShow = status === "no_show";
    const isCompleted = status === "completed";

    if (isCurrent) {
      totalBookings += 1;
      if (isCompleted) completedBookings += 1;
      if (isNoShow) noShowsCount += 1;
      if (isCancelled) cancellationsCount += 1;
      if (bookingType === "table") tableBookingsCount += 1;
      if (bookingType === "appointment") appointmentBookingsCount += 1;

      if (!isCancelled) {
        const dayBucket = dailyByKey.get(dateKey);
        if (dayBucket) {
          dayBucket.count += 1;
        }
        const weekday = getWeekdayFromDateKey(dateKey);
        if (weekday !== null) {
          weekdayCounts.set(weekday, (weekdayCounts.get(weekday) ?? 0) + 1);
        }
        const hour = parseHourFromTime(row.reservation_time);
        if (hour !== null) {
          hourCounts.set(hour, (hourCounts.get(hour) ?? 0) + 1);
        }
      }
    } else if (isPrevious) {
      previousTotalBookings += 1;
      if (isCompleted) previousCompletedBookings += 1;
      if (isNoShow) previousNoShowsCount += 1;
      if (isCancelled) previousCancellationsCount += 1;
    }
  }

  return {
    totalBookings,
    previousTotalBookings,
    completedBookings,
    previousCompletedBookings,
    noShowsCount,
    previousNoShowsCount,
    cancellationsCount,
    previousCancellationsCount,
    tableBookingsCount,
    appointmentBookingsCount,
    dailySeries,
    busiestDays: buildWeekdayBuckets(weekdayCounts, locale),
    busiestHours: buildHourBuckets(hourCounts),
  };
}
