import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveAnalyticsWindows } from "./shared";
import { loadOrdersAnalytics } from "./orders-adapter";
import { loadReservationsAnalytics } from "./reservations-adapter";
import { loadCommerceAnalytics } from "./commerce-adapter";
import { loadRentalsAnalytics } from "./rentals-adapter";
import { loadReviewsAnalytics } from "./reviews-adapter";
import type {
  AnalyticsPeriodDays,
  BusinessAnalyticsData,
  MoneyCalculationKey,
} from "./types";

export * from "./types";
export * from "./shared";

export interface BusinessCapabilityFlags {
  foodOrders: boolean;
  tableReservations: boolean;
  appointmentBookings: boolean;
  rental: boolean;
  products: boolean;
}

export async function loadBusinessAnalyticsData(
  admin: SupabaseClient,
  params: {
    businessId: string;
    organizerId: string;
    organizerUserId: string | null;
    capabilities: BusinessCapabilityFlags;
    periodDays: AnalyticsPeriodDays;
    timezone: string;
    locale: string;
  }
): Promise<BusinessAnalyticsData> {
  const {
    businessId,
    organizerId,
    organizerUserId,
    capabilities,
    periodDays,
    timezone,
    locale,
  } = params;

  const windows = resolveAnalyticsWindows(periodDays, timezone);

  const [ordersRaw, reservationsRaw, commerce, rentalsRaw, reviews] = await Promise.all([
    loadOrdersAnalytics(admin, { businessId, organizerId, windows, locale }),
    loadReservationsAnalytics(admin, { businessId, windows, locale }),
    loadCommerceAnalytics(admin, {
      businessId,
      organizerUserId,
      includeShop: capabilities.products,
      includePos: true,
      includeInventory: true,
      windows,
      locale,
    }),
    loadRentalsAnalytics(admin, { businessId, organizerId, windows, locale }),
    loadReviewsAnalytics(admin, { organizerId, windows }),
  ]);

  const orders =
    capabilities.foodOrders ||
    ordersRaw.totalOrdersCount > 0 ||
    ordersRaw.previousTotalOrdersCount > 0
      ? ordersRaw
      : undefined;

  const reservations =
    capabilities.tableReservations ||
    capabilities.appointmentBookings ||
    reservationsRaw.totalBookings > 0 ||
    reservationsRaw.previousTotalBookings > 0
      ? reservationsRaw
      : undefined;

  const rentals =
    capabilities.rental ||
    rentalsRaw.bookingsCount > 0 ||
    rentalsRaw.previousBookingsCount > 0 ||
    rentalsRaw.vehicleUsage.length > 0 ||
    rentalsRaw.earnedByCurrency.length > 0 ||
    rentalsRaw.unpaidByCurrency.length > 0
      ? rentalsRaw
      : undefined;

  const moneyCalculations: MoneyCalculationKey[] = [];
  if (orders) moneyCalculations.push("orders");
  if (commerce?.hasShop) moneyCalculations.push("shop");
  if (commerce?.posCompletedCount || commerce?.posSalesByCurrency.length) {
    moneyCalculations.push("pos");
  }
  if (rentals) {
    moneyCalculations.push("rentals_earned", "rentals_unpaid");
  }

  return {
    businessId,
    organizerId,
    periodDays,
    timezone: windows.timezone,
    currentStartDateKey: windows.currentStartDateKey,
    currentEndDateKey: windows.currentEndDateKey,
    previousStartDateKey: windows.previousStartDateKey,
    previousEndDateKey: windows.previousEndDateKey,
    orders,
    reservations,
    commerce:
      commerce &&
      (commerce.hasShop ||
        commerce.posCompletedCount > 0 ||
        commerce.previousPosCompletedCount > 0 ||
        commerce.hasInventory)
        ? commerce
        : undefined,
    rentals,
    reviews,
    moneyCalculations,
  };
}
