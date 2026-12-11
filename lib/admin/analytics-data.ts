import "server-only";

/**
 * Platform-wide analytics for admins (app/admin/analytics).
 *
 * Money is always grouped per currency and never summed across currencies.
 * Definitions mirror the business analytics adapters:
 * - Sales: paid, non-cancelled, non-refunded orders (`orders.total_amount`).
 * - Orders: non-cancelled orders.
 * - Bookings: non-cancelled reservations plus non-cancelled/expired/no-show
 *   rental bookings; rental revenue from applied rental payments
 *   (credits minus refunds).
 * - Tickets: paid ticket orders (valid/used/completed/paid) — quantity and
 *   `total_amount` revenue.
 * - Donations: completed/succeeded donations.
 *
 * Rows are paged with a hard ceiling; hitting it marks the result
 * approximate instead of silently truncating.
 */

import { createSupabaseAdmin } from "@/lib/supabase-admin";
import {
  addCurrencyAmount,
  mergeCurrencyComparisons,
  parseAnalyticsPeriodDays,
  resolveAnalyticsWindows,
} from "@/lib/analytics/business/shared";
import type { AnalyticsPeriodDays, CurrencyComparison } from "@/lib/analytics/business/types";

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

const PAID_TICKET_STATUSES = ["valid", "used", "completed", "paid"];
const COUNTED_DONATION_STATUSES = ["completed", "succeeded"];

type Row = Record<string, unknown>;

type RowFilter =
  | { column: string; op: "eq"; value: string | boolean }
  | { column: string; op: "in"; value: string[] };

async function fetchPagedAdmin(
  table: string,
  columns: string,
  fromIso: string,
  toIso: string,
  filter?: RowFilter
): Promise<{ rows: Row[]; approximate: boolean }> {
  const admin = createSupabaseAdmin();
  const rows: Row[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let query = admin
      .from(table)
      .select(columns)
      .gte("created_at", fromIso)
      .lte("created_at", toIso)
      .order("created_at", { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (filter?.op === "eq") query = query.eq(filter.column, filter.value);
    else if (filter?.op === "in") query = query.in(filter.column, filter.value);
    const { data, error } = await query;
    if (error) throw new Error(`Admin analytics ${table} fetch failed.`);
    const batch = ((data ?? []) as unknown) as Row[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return { rows, approximate: false };
  }
  return { rows, approximate: true };
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function currencyOf(row: Row): string {
  const cur = str(row.currency).trim().toUpperCase();
  return cur || "USD";
}

export interface OrganizerAnalyticsRow {
  id: string;
  name: string;
  salesByCurrency: Array<{ currency: string; amount: number }>;
  ordersCount: number;
  bookingsCount: number;
  ticketsQuantity: number;
  ticketsRevenueByCurrency: Array<{ currency: string; amount: number }>;
  donationsCount: number;
  donationsByCurrency: Array<{ currency: string; amount: number }>;
  rentalRevenueByCurrency: Array<{ currency: string; amount: number }>;
}

export interface AdminAnalyticsData {
  periodDays: AnalyticsPeriodDays;
  timezone: string;
  currentStartDateKey: string;
  currentEndDateKey: string;
  approximate: boolean;
  salesByCurrency: CurrencyComparison[];
  ordersCount: number;
  previousOrdersCount: number;
  paidOrdersCount: number;
  previousPaidOrdersCount: number;
  bookingsCount: number;
  previousBookingsCount: number;
  reservationsCount: number;
  rentalBookingsCount: number;
  rentalRevenueByCurrency: CurrencyComparison[];
  ticketsQuantity: number;
  previousTicketsQuantity: number;
  ticketsRevenueByCurrency: CurrencyComparison[];
  donationsCount: number;
  previousDonationsCount: number;
  donationsByCurrency: CurrencyComparison[];
  organizers: OrganizerAnalyticsRow[];
}

export async function loadAdminAnalytics(
  periodDaysInput: string | string[] | undefined,
  timezone: string
): Promise<AdminAnalyticsData> {
  const periodDays = parseAnalyticsPeriodDays(
    Array.isArray(periodDaysInput) ? periodDaysInput[0] : periodDaysInput
  );
  const windows = resolveAnalyticsWindows(periodDays, timezone);
  const admin = createSupabaseAdmin();

  const windowPair = (table: string, columns: string, filter?: RowFilter) =>
    Promise.all([
      fetchPagedAdmin(table, columns, windows.currentFromIso, windows.currentToIso, filter),
      fetchPagedAdmin(
        table,
        columns,
        windows.previousFrom.toISOString(),
        windows.previousTo.toISOString(),
        filter
      ),
    ]);

  const [
    ordersPair,
    reservationsPair,
    rentalBookingsPair,
    rentalPaymentsPair,
    ticketOrdersPair,
    donationsPair,
  ] = await Promise.all([
    windowPair("orders", "organizer_id, business_id, total_amount, currency, status, payment_status"),
    windowPair("reservations", "organizer_id, status"),
    windowPair("rental_bookings", "id, business_id, status"),
    windowPair("rental_payments", "booking_id, organizer_id, amount, currency, direction, kind, applied", {
      column: "applied",
      op: "eq",
      value: true,
    }),
    windowPair("ticket_orders", "ticket_id, quantity, total_amount, currency, status", {
      column: "status",
      op: "in",
      value: PAID_TICKET_STATUSES,
    }),
    windowPair("donations", "fundraiser_id, amount, currency", {
      column: "status",
      op: "in",
      value: COUNTED_DONATION_STATUSES,
    }),
  ]);

  // --- Orders / sales (current window drives organizer rows) ---
  const salesCurrent: Record<string, number> = {};
  const salesPrevious: Record<string, number> = {};
  let ordersCount = 0;
  let previousOrdersCount = 0;
  let paidOrdersCount = 0;
  let previousPaidOrdersCount = 0;
  const organizerMap = new Map<string, OrganizerAnalyticsRow>();

  function organizerRow(id: string): OrganizerAnalyticsRow {
    let row = organizerMap.get(id);
    if (!row) {
      row = {
        id,
        name: id.slice(0, 8),
        salesByCurrency: [],
        ordersCount: 0,
        bookingsCount: 0,
        ticketsQuantity: 0,
        ticketsRevenueByCurrency: [],
        donationsCount: 0,
        donationsByCurrency: [],
        rentalRevenueByCurrency: [],
      };
      organizerMap.set(id, row);
    }
    return row;
  }

  function addToOrganizerMoney(
    organizerId: string,
    field: "salesByCurrency" | "ticketsRevenueByCurrency" | "donationsByCurrency" | "rentalRevenueByCurrency",
    currency: string,
    amount: number
  ) {
    const row = organizerRow(organizerId);
    const list = row[field];
    const existing = list.find((entry) => entry.currency === currency);
    if (existing) existing.amount += amount;
    else list.push({ currency, amount });
  }

  const isPaidSale = (row: Row) => {
    const status = str(row.status).toLowerCase();
    return (
      str(row.payment_status).toLowerCase() === "paid" &&
      status !== "cancelled" &&
      status !== "refunded"
    );
  };

  for (const row of ordersPair[0].rows) {
    const status = str(row.status).toLowerCase();
    if (status === "cancelled") continue;
    ordersCount += 1;
    const organizerId = str(row.organizer_id);
    if (organizerId) organizerRow(organizerId).ordersCount += 1;
    if (isPaidSale(row)) {
      paidOrdersCount += 1;
      const amount = Number(row.total_amount ?? 0);
      if (Number.isFinite(amount) && amount !== 0) {
        addCurrencyAmount(salesCurrent, currencyOf(row), amount);
        if (organizerId) addToOrganizerMoney(organizerId, "salesByCurrency", currencyOf(row), amount);
      }
    }
  }
  for (const row of ordersPair[1].rows) {
    const status = str(row.status).toLowerCase();
    if (status === "cancelled") continue;
    previousOrdersCount += 1;
    if (isPaidSale(row)) {
      previousPaidOrdersCount += 1;
      const amount = Number(row.total_amount ?? 0);
      if (Number.isFinite(amount) && amount !== 0) {
        addCurrencyAmount(salesPrevious, currencyOf(row), amount);
      }
    }
  }

  // --- Bookings: reservations + rental bookings ---
  let reservationsCount = 0;
  let previousReservationsCount = 0;
  for (const row of reservationsPair[0].rows) {
    if (str(row.status).toLowerCase() === "cancelled") continue;
    reservationsCount += 1;
    const organizerId = str(row.organizer_id);
    if (organizerId) organizerRow(organizerId).bookingsCount += 1;
  }
  for (const row of reservationsPair[1].rows) {
    if (str(row.status).toLowerCase() === "cancelled") continue;
    previousReservationsCount += 1;
  }

  const rentalBookingBusiness = new Map<string, string>();
  for (const row of [...rentalBookingsPair[0].rows, ...rentalBookingsPair[1].rows]) {
    rentalBookingBusiness.set(str(row.id), str(row.business_id));
  }
  const countRentalBooking = (row: Row) => {
    const status = str(row.status).toLowerCase();
    return !["cancelled", "expired", "no_show"].includes(status);
  };
  const rentalBookingsCurrent = rentalBookingsPair[0].rows.filter(countRentalBooking);
  const rentalBookingsPrevious = rentalBookingsPair[1].rows.filter(countRentalBooking);

  // Business -> organizer (only for businesses appearing in rental bookings)
  const businessIds = Array.from(
    new Set(rentalBookingsCurrent.map((r) => str(r.business_id)).filter(Boolean))
  );
  const businessOrganizer = new Map<string, string>();
  for (let i = 0; i < businessIds.length; i += 200) {
    const chunk = businessIds.slice(i, i + 200);
    const { data } = await admin.from("businesses").select("id, organizer_id").in("id", chunk);
    for (const row of ((data ?? []) as unknown) as Row[]) {
      businessOrganizer.set(str(row.id), str(row.organizer_id));
    }
  }
  for (const row of rentalBookingsCurrent) {
    const organizerId = businessOrganizer.get(str(row.business_id)) ?? "";
    if (organizerId) organizerRow(organizerId).bookingsCount += 1;
  }

  // --- Rental revenue (applied payments, credits minus refunds) ---
  const rentalRevenueCurrent: Record<string, number> = {};
  const rentalRevenuePrevious: Record<string, number> = {};
  const applyRentalPayment = (
    row: Row,
    target: Record<string, number>,
    byOrganizer: boolean
  ) => {
    if (row.applied === false) return;
    const amount = Number(row.amount ?? 0);
    if (!Number.isFinite(amount) || amount <= 0) return;
    const isDebit = str(row.direction) === "debit" || str(row.kind) === "refund";
    const signed = isDebit ? -amount : amount;
    addCurrencyAmount(target, currencyOf(row), signed);
    if (byOrganizer) {
      const organizerId = str(row.organizer_id);
      if (organizerId) {
        addToOrganizerMoney(organizerId, "rentalRevenueByCurrency", currencyOf(row), signed);
      }
    }
  };
  for (const row of rentalPaymentsPair[0].rows) applyRentalPayment(row, rentalRevenueCurrent, true);
  for (const row of rentalPaymentsPair[1].rows) applyRentalPayment(row, rentalRevenuePrevious, false);

  // --- Tickets (organizer via tickets -> events) ---
  const ticketIds = Array.from(
    new Set(ticketOrdersPair[0].rows.map((r) => str(r.ticket_id)).filter(Boolean))
  );
  const ticketEvent = new Map<string, string>();
  for (let i = 0; i < ticketIds.length; i += 200) {
    const chunk = ticketIds.slice(i, i + 200);
    const { data } = await admin.from("tickets").select("id, event_id").in("id", chunk);
    for (const row of ((data ?? []) as unknown) as Row[]) {
      ticketEvent.set(str(row.id), str(row.event_id));
    }
  }
  const eventIds = Array.from(new Set([...ticketEvent.values()].filter(Boolean)));
  const eventOrganizer = new Map<string, string>();
  for (let i = 0; i < eventIds.length; i += 200) {
    const chunk = eventIds.slice(i, i + 200);
    const { data } = await admin.from("events").select("id, organizer_id").in("id", chunk);
    for (const row of ((data ?? []) as unknown) as Row[]) {
      eventOrganizer.set(str(row.id), str(row.organizer_id));
    }
  }

  const ticketsRevenueCurrent: Record<string, number> = {};
  const ticketsRevenuePrevious: Record<string, number> = {};
  let ticketsQuantity = 0;
  let previousTicketsQuantity = 0;
  for (const row of ticketOrdersPair[0].rows) {
    const qty = Number(row.quantity ?? 0);
    const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
    ticketsQuantity += safeQty;
    const amount = Number(row.total_amount ?? 0);
    if (Number.isFinite(amount) && amount !== 0) {
      addCurrencyAmount(ticketsRevenueCurrent, currencyOf(row), amount);
    }
    const organizerId = eventOrganizer.get(ticketEvent.get(str(row.ticket_id)) ?? "") ?? "";
    if (organizerId) {
      const entry = organizerRow(organizerId);
      entry.ticketsQuantity += safeQty;
      if (Number.isFinite(amount) && amount !== 0) {
        addToOrganizerMoney(organizerId, "ticketsRevenueByCurrency", currencyOf(row), amount);
      }
    }
  }
  for (const row of ticketOrdersPair[1].rows) {
    const qty = Number(row.quantity ?? 0);
    previousTicketsQuantity += Number.isFinite(qty) && qty > 0 ? qty : 0;
    const amount = Number(row.total_amount ?? 0);
    if (Number.isFinite(amount) && amount !== 0) {
      addCurrencyAmount(ticketsRevenuePrevious, currencyOf(row), amount);
    }
  }

  // --- Donations (organizer via fundraisers) ---
  const fundraiserIds = Array.from(
    new Set(donationsPair[0].rows.map((r) => str(r.fundraiser_id)).filter(Boolean))
  );
  const fundraiserOrganizer = new Map<string, string>();
  for (let i = 0; i < fundraiserIds.length; i += 200) {
    const chunk = fundraiserIds.slice(i, i + 200);
    const { data } = await admin.from("fundraisers").select("id, organizer_id").in("id", chunk);
    for (const row of ((data ?? []) as unknown) as Row[]) {
      fundraiserOrganizer.set(str(row.id), str(row.organizer_id));
    }
  }

  const donationsCurrent: Record<string, number> = {};
  const donationsPrevious: Record<string, number> = {};
  let donationsCount = 0;
  let previousDonationsCount = 0;
  for (const row of donationsPair[0].rows) {
    donationsCount += 1;
    const amount = Number(row.amount ?? 0);
    if (Number.isFinite(amount) && amount !== 0) {
      addCurrencyAmount(donationsCurrent, currencyOf(row), amount);
    }
    const organizerId = fundraiserOrganizer.get(str(row.fundraiser_id)) ?? "";
    if (organizerId) {
      organizerRow(organizerId).donationsCount += 1;
      if (Number.isFinite(amount) && amount !== 0) {
        addToOrganizerMoney(organizerId, "donationsByCurrency", currencyOf(row), amount);
      }
    }
  }
  for (const row of donationsPair[1].rows) {
    previousDonationsCount += 1;
    const amount = Number(row.amount ?? 0);
    if (Number.isFinite(amount) && amount !== 0) {
      addCurrencyAmount(donationsPrevious, currencyOf(row), amount);
    }
  }

  // --- Organizer names for rows that appear ---
  const organizerIds = Array.from(organizerMap.keys());
  const organizerNames = new Map<string, string>();
  for (let i = 0; i < organizerIds.length; i += 200) {
    const chunk = organizerIds.slice(i, i + 200);
    const { data } = await admin.from("organizers").select("id, name").in("id", chunk);
    for (const row of ((data ?? []) as unknown) as Row[]) {
      organizerNames.set(str(row.id), str(row.name));
    }
  }
  const organizers = Array.from(organizerMap.values())
    .map((row) => ({
      ...row,
      name: organizerNames.get(row.id)?.trim() || row.name,
      salesByCurrency: row.salesByCurrency.sort((a, b) => b.amount - a.amount),
      ticketsRevenueByCurrency: row.ticketsRevenueByCurrency.sort((a, b) => b.amount - a.amount),
      donationsByCurrency: row.donationsByCurrency.sort((a, b) => b.amount - a.amount),
      rentalRevenueByCurrency: row.rentalRevenueByCurrency.sort((a, b) => b.amount - a.amount),
    }))
    .sort((a, b) => {
      const activity = (r: OrganizerAnalyticsRow) =>
        r.ordersCount + r.bookingsCount + r.ticketsQuantity + r.donationsCount;
      return activity(b) - activity(a);
    });

  const approximate =
    ordersPair[0].approximate || ordersPair[1].approximate ||
    reservationsPair[0].approximate || reservationsPair[1].approximate ||
    rentalBookingsPair[0].approximate || rentalBookingsPair[1].approximate ||
    rentalPaymentsPair[0].approximate || rentalPaymentsPair[1].approximate ||
    ticketOrdersPair[0].approximate || ticketOrdersPair[1].approximate ||
    donationsPair[0].approximate || donationsPair[1].approximate;

  return {
    periodDays,
    timezone: windows.timezone,
    currentStartDateKey: windows.currentStartDateKey,
    currentEndDateKey: windows.currentEndDateKey,
    approximate,
    salesByCurrency: mergeCurrencyComparisons(salesCurrent, salesPrevious),
    ordersCount,
    previousOrdersCount,
    paidOrdersCount,
    previousPaidOrdersCount,
    bookingsCount:
      reservationsCount + rentalBookingsCurrent.length,
    previousBookingsCount:
      previousReservationsCount + rentalBookingsPrevious.length,
    reservationsCount,
    rentalBookingsCount: rentalBookingsCurrent.length,
    rentalRevenueByCurrency: mergeCurrencyComparisons(rentalRevenueCurrent, rentalRevenuePrevious),
    ticketsQuantity,
    previousTicketsQuantity,
    ticketsRevenueByCurrency: mergeCurrencyComparisons(ticketsRevenueCurrent, ticketsRevenuePrevious),
    donationsCount,
    previousDonationsCount,
    donationsByCurrency: mergeCurrencyComparisons(donationsCurrent, donationsPrevious),
    organizers,
  };
}
