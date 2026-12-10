export type AnalyticsPeriodDays = 1 | 7 | 30 | 90;

export interface CurrencyComparison {
  currency: string;
  current: number;
  previous: number;
  deltaPercent: number | null;
}

export interface DailyMetricPoint {
  dateKey: string;
  label: string;
  count: number;
  amountsByCurrency: Record<string, number>;
}

export interface HourBucket {
  hour: number;
  label: string;
  count: number;
}

export interface WeekdayBucket {
  weekday: number;
  label: string;
  count: number;
}

export interface RankedMetricItem {
  id: string;
  name: string;
  count: number;
  subtitle?: string;
  amountsByCurrency?: Record<string, number>;
}

export interface OrdersAnalyticsData {
  salesByCurrency: CurrencyComparison[];
  averageOrderByCurrency: CurrencyComparison[];
  paidOrdersCount: number;
  previousPaidOrdersCount: number;
  totalOrdersCount: number;
  previousTotalOrdersCount: number;
  cancellationsCount: number;
  previousCancellationsCount: number;
  dailySeries: DailyMetricPoint[];
  busiestHours: HourBucket[];
  bestDishes: RankedMetricItem[];
  prepTimeMinutes: number | null;
  prepTimeSampleCount: number;
  delivery?: {
    completedCount: number;
    previousCompletedCount: number;
    failedCount: number;
    previousFailedCount: number;
  };
}

export interface ReservationsAnalyticsData {
  totalBookings: number;
  previousTotalBookings: number;
  completedBookings: number;
  previousCompletedBookings: number;
  noShowsCount: number;
  previousNoShowsCount: number;
  cancellationsCount: number;
  previousCancellationsCount: number;
  tableBookingsCount: number;
  appointmentBookingsCount: number;
  dailySeries: DailyMetricPoint[];
  busiestDays: WeekdayBucket[];
  busiestHours: HourBucket[];
}

export interface LowStockItem {
  id: string;
  name: string;
  sku: string | null;
  onHand: number;
  minStock: number;
  unit: string;
}

export interface CommerceAnalyticsData {
  hasShop: boolean;
  hasPos: boolean;
  hasInventory: boolean;
  shopSalesByCurrency: CurrencyComparison[];
  shopPaidOrdersCount: number;
  previousShopPaidOrdersCount: number;
  shopBestProducts: RankedMetricItem[];
  posSalesByCurrency: CurrencyComparison[];
  posCompletedCount: number;
  previousPosCompletedCount: number;
  posPartiallyRefundedCount: number;
  posRefundsTableAvailable: boolean;
  posBestItems: RankedMetricItem[];
  dailySeries: DailyMetricPoint[];
  inventoryTrackedCount: number;
  lowStockItems: LowStockItem[];
}

export interface RentalsAnalyticsData {
  earnedByCurrency: CurrencyComparison[];
  bookingsCount: number;
  previousBookingsCount: number;
  activeInPeriodCount: number;
  pickupsCount: number;
  returnsCount: number;
  unpaidByCurrency: Array<{ currency: string; amount: number; bookingCount: number }>;
  dailySeries: DailyMetricPoint[];
  vehicleUsage: RankedMetricItem[];
}

export interface ReviewsAnalyticsData {
  averageRating: number | null;
  totalApprovedCount: number;
  newReviewsCount: number;
  previousNewReviewsCount: number;
}

export type MoneyCalculationKey =
  | "orders"
  | "shop"
  | "pos"
  | "rentals_earned"
  | "rentals_unpaid";

export interface BusinessAnalyticsData {
  businessId: string;
  organizerId: string;
  periodDays: AnalyticsPeriodDays;
  timezone: string;
  currentStartDateKey: string;
  currentEndDateKey: string;
  previousStartDateKey: string;
  previousEndDateKey: string;
  orders?: OrdersAnalyticsData;
  reservations?: ReservationsAnalyticsData;
  commerce?: CommerceAnalyticsData;
  rentals?: RentalsAnalyticsData;
  reviews?: ReviewsAnalyticsData;
  moneyCalculations: MoneyCalculationKey[];
}
