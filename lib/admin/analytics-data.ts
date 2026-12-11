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
  createEmptyDailySeries,
  getDateKeyInTimezone,
  mergeCurrencyComparisons,
  minorToMajorAmount,
  parseAnalyticsPeriodDays,
  resolveAnalyticsWindows,
} from "@/lib/analytics/business/shared";
import type {
  AnalyticsPeriodDays,
  CurrencyComparison,
  DailyMetricPoint,
} from "@/lib/analytics/business/types";

export const NO_ORGANIZER_ID = "__no_organizer__";

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

const PAID_TICKET_STATUSES = ["valid", "used", "completed", "paid"];
const COUNTED_DONATION_STATUSES = ["completed", "succeeded"];
const POS_COUNTED_STATUSES = ["completed", "partially_refunded"];
const SHOP_COUNTED_STATUSES = ["paid", "shipped", "completed"];

type Row = Record<string, unknown>;

type RowFilter =
  | { column: string; op: "eq"; value: string | boolean }
  | { column: string; op: "in"; value: string[] };

async function fetchPagedAdmin(
  table: string,
  columns: string,
  fromIso: string,
  toIso: string,
  filter?: RowFilter,
  dateColumn: string = "created_at"
): Promise<{ rows: Row[]; approximate: boolean }> {
  const admin = createSupabaseAdmin();
  const rows: Row[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let query = admin
      .from(table)
      .select(columns)
      .gte(dateColumn, fromIso)
      .lte(dateColumn, toIso)
      .order(dateColumn, { ascending: true })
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

export interface PlatformGrowthPoint {
  dateKey: string;
  label: string;
  users: number;
  organizers: number;
  businesses: number;
  events: number;
  fundraisers: number;
  donations: number;
}

export interface AdminTopFundraiser {
  id: string;
  title: string;
  goal: number | null;
  raisedByCurrency: Array<{ currency: string; amount: number }>;
}

export interface AdminAnalyticsData {
  periodDays: AnalyticsPeriodDays;
  timezone: string;
  currentStartDateKey: string;
  currentEndDateKey: string;
  approximate: boolean;
  salesByCurrency: CurrencyComparison[];
  orderSalesByCurrency: CurrencyComparison[];
  posSalesByCurrency: CurrencyComparison[];
  shopSalesByCurrency: CurrencyComparison[];
  ordersCount: number;
  previousOrdersCount: number;
  paidOrdersCount: number;
  previousPaidOrdersCount: number;
  posSalesCount: number;
  previousPosSalesCount: number;
  shopOrdersCount: number;
  previousShopOrdersCount: number;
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
  // Platform tab
  totalOrganizersCount: number;
  activeOrganizersCount: number;
  inactiveOrganizersCount: number;
  newUsersCount: number;
  previousNewUsersCount: number;
  newOrganizersCount: number;
  previousNewOrganizersCount: number;
  newBusinessesCount: number;
  previousNewBusinessesCount: number;
  newEventsCount: number;
  previousNewEventsCount: number;
  newFundraisersCount: number;
  previousNewFundraisersCount: number;
  newProductsCount: number;
  previousNewProductsCount: number;
  platformSeries: PlatformGrowthPoint[];
  donationDailySeries: DailyMetricPoint[];
  topFundraisers: AdminTopFundraiser[];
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

  const windowPair = (
    table: string,
    columns: string,
    filter?: RowFilter,
    dateColumn: string = "created_at"
  ) =>
    Promise.all([
      fetchPagedAdmin(
        table,
        columns,
        windows.currentFromIso,
        windows.currentToIso,
        filter,
        dateColumn
      ),
      fetchPagedAdmin(
        table,
        columns,
        windows.previousFrom.toISOString(),
        windows.previousTo.toISOString(),
        filter,
        dateColumn
      ),
    ]);

  const [
    ordersPair,
    posSalesPair,
    productOrdersPair,
    reservationsPair,
    rentalBookingsPair,
    rentalPaymentsPair,
    ticketOrdersPair,
    donationsPair,
    profilesPair,
    organizersPair,
    businessesPair,
    eventsPair,
    fundraisersPair,
    productsPair,
    totalOrgsRes,
    topFundraisersRes,
  ] = await Promise.all([
    windowPair("orders", "organizer_id, business_id, total_amount, currency, status, payment_status"),
    windowPair(
      "pos_sales",
      "id, business_id, status, currency, total_minor",
      { column: "status", op: "in", value: POS_COUNTED_STATUSES },
      "sold_at"
    ),
    windowPair("product_orders", "product_id, total_amount, currency, status", {
      column: "status",
      op: "in",
      value: SHOP_COUNTED_STATUSES,
    }),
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
    windowPair("donations", "fundraiser_id, amount, currency, created_at", {
      column: "status",
      op: "in",
      value: COUNTED_DONATION_STATUSES,
    }),
    windowPair("profiles", "id, created_at"),
    windowPair("organizers", "id, created_at"),
    windowPair("businesses", "id, created_at"),
    windowPair("events", "id, created_at"),
    windowPair("fundraisers", "id, created_at"),
    windowPair("products", "id, created_at"),
    admin.from("organizers").select("id", { count: "exact", head: true }),
    admin
      .from("fundraisers")
      .select("id, title, goal, raised")
      .is("deleted_at", null)
      .order("raised", { ascending: false })
      .limit(5),
  ]);

  // --- Orders / sales (current window drives organizer rows) ---
  const salesCurrent: Record<string, number> = {};
  const salesPrevious: Record<string, number> = {};
  const orderSalesCurrent: Record<string, number> = {};
  const orderSalesPrevious: Record<string, number> = {};
  const posSalesCurrent: Record<string, number> = {};
  const posSalesPrevious: Record<string, number> = {};
  const shopSalesCurrent: Record<string, number> = {};
  const shopSalesPrevious: Record<string, number> = {};
  let ordersCount = 0;
  let previousOrdersCount = 0;
  let paidOrdersCount = 0;
  let previousPaidOrdersCount = 0;
  let posSalesCount = 0;
  let previousPosSalesCount = 0;
  let shopOrdersCount = 0;
  let previousShopOrdersCount = 0;
  const organizerMap = new Map<string, OrganizerAnalyticsRow>();

  function resolveOrgKey(organizerId: string): string {
    return organizerId.trim() || NO_ORGANIZER_ID;
  }

  function organizerRow(rawId: string): OrganizerAnalyticsRow {
    const id = resolveOrgKey(rawId);
    let row = organizerMap.get(id);
    if (!row) {
      row = {
        id,
        name: id === NO_ORGANIZER_ID ? "No organizer" : id.slice(0, 8),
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
    const organizerId = resolveOrgKey(str(row.organizer_id));
    organizerRow(organizerId).ordersCount += 1;
    if (isPaidSale(row)) {
      paidOrdersCount += 1;
      const amount = Number(row.total_amount ?? 0);
      if (Number.isFinite(amount) && amount > 0) {
        const cur = currencyOf(row);
        addCurrencyAmount(salesCurrent, cur, amount);
        addCurrencyAmount(orderSalesCurrent, cur, amount);
        addToOrganizerMoney(organizerId, "salesByCurrency", cur, amount);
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
      if (Number.isFinite(amount) && amount > 0) {
        const cur = currencyOf(row);
        addCurrencyAmount(salesPrevious, cur, amount);
        addCurrencyAmount(orderSalesPrevious, cur, amount);
      }
    }
  }

  // --- Shared business_id -> organizer_id map (POS + rentals) ---
  const countRentalBooking = (row: Row) => {
    const status = str(row.status).toLowerCase();
    return !["cancelled", "expired", "no_show"].includes(status);
  };
  const rentalBookingsCurrent = rentalBookingsPair[0].rows.filter(countRentalBooking);
  const rentalBookingsPrevious = rentalBookingsPair[1].rows.filter(countRentalBooking);

  const allBusinessIds = Array.from(
    new Set(
      [
        ...rentalBookingsCurrent.map((r) => str(r.business_id)),
        ...posSalesPair[0].rows.map((r) => str(r.business_id)),
      ].filter(Boolean)
    )
  );
  const businessOrganizer = new Map<string, string>();
  for (let i = 0; i < allBusinessIds.length; i += 200) {
    const chunk = allBusinessIds.slice(i, i + 200);
    const { data } = await admin.from("businesses").select("id, organizer_id").in("id", chunk);
    for (const row of ((data ?? []) as unknown) as Row[]) {
      businessOrganizer.set(str(row.id), str(row.organizer_id));
    }
  }

  // --- POS sales (subtracting pos_refunds if migration 322 table exists) ---
  const partialSaleIds = [...posSalesPair[0].rows, ...posSalesPair[1].rows]
    .filter((r) => str(r.status).toLowerCase() === "partially_refunded")
    .map((r) => str(r.id))
    .filter(Boolean);
  const posRefundedMinor = new Map<string, number>();
  for (let i = 0; i < partialSaleIds.length; i += 200) {
    const chunk = partialSaleIds.slice(i, i + 200);
    const { data, error } = await admin
      .from("pos_refunds")
      .select("sale_id, amount_minor")
      .in("sale_id", chunk);
    if (error) break;
    for (const r of ((data ?? []) as unknown) as Row[]) {
      const sid = str(r.sale_id);
      const minor = Number(r.amount_minor ?? 0);
      if (sid && Number.isFinite(minor) && minor > 0) {
        posRefundedMinor.set(sid, (posRefundedMinor.get(sid) ?? 0) + minor);
      }
    }
  }
  for (const row of posSalesPair[0].rows) {
    posSalesCount += 1;
    const cur = currencyOf(row);
    const grossMinor = Number(row.total_minor ?? 0);
    const refundMinor =
      str(row.status).toLowerCase() === "partially_refunded"
        ? posRefundedMinor.get(str(row.id)) ?? 0
        : 0;
    const amount = minorToMajorAmount(Math.max(0, grossMinor - refundMinor), cur);
    const organizerId = resolveOrgKey(businessOrganizer.get(str(row.business_id)) ?? "");
    if (amount > 0) {
      addCurrencyAmount(salesCurrent, cur, amount);
      addCurrencyAmount(posSalesCurrent, cur, amount);
      addToOrganizerMoney(organizerId, "salesByCurrency", cur, amount);
    }
  }
  for (const row of posSalesPair[1].rows) {
    previousPosSalesCount += 1;
    const cur = currencyOf(row);
    const grossMinor = Number(row.total_minor ?? 0);
    const refundMinor =
      str(row.status).toLowerCase() === "partially_refunded"
        ? posRefundedMinor.get(str(row.id)) ?? 0
        : 0;
    const amount = minorToMajorAmount(Math.max(0, grossMinor - refundMinor), cur);
    if (amount > 0) {
      addCurrencyAmount(salesPrevious, cur, amount);
      addCurrencyAmount(posSalesPrevious, cur, amount);
    }
  }

  // --- Shop product_orders (products.owner_id -> organizers.user_id) ---
  const shopProductIds = Array.from(
    new Set(productOrdersPair[0].rows.map((r) => str(r.product_id)).filter(Boolean))
  );
  const productOwner = new Map<string, string>();
  for (let i = 0; i < shopProductIds.length; i += 200) {
    const chunk = shopProductIds.slice(i, i + 200);
    const { data } = await admin.from("products").select("id, owner_id").in("id", chunk);
    for (const row of ((data ?? []) as unknown) as Row[]) {
      productOwner.set(str(row.id), str(row.owner_id));
    }
  }
  const ownerUserIds = Array.from(new Set([...productOwner.values()].filter(Boolean)));
  const userOrganizerIds = new Map<string, string[]>();
  for (let i = 0; i < ownerUserIds.length; i += 200) {
    const chunk = ownerUserIds.slice(i, i + 200);
    const { data } = await admin.from("organizers").select("id, user_id").in("user_id", chunk);
    for (const row of ((data ?? []) as unknown) as Row[]) {
      const uid = str(row.user_id);
      const oid = str(row.id);
      if (uid && oid) {
        const list = userOrganizerIds.get(uid) ?? [];
        list.push(oid);
        userOrganizerIds.set(uid, list);
      }
    }
  }
  // Assign shop sales to an organizer ONLY if that owner has exactly 1 organizer;
  // if they own multiple organizers, avoid guessing and assign to No organizer.
  const userSingleOrganizer = new Map<string, string>();
  for (const [uid, oids] of userOrganizerIds.entries()) {
    if (oids.length === 1) {
      userSingleOrganizer.set(uid, oids[0]);
    }
  }
  for (const row of productOrdersPair[0].rows) {
    shopOrdersCount += 1;
    const amount = Number(row.total_amount ?? 0);
    if (Number.isFinite(amount) && amount > 0) {
      const cur = currencyOf(row);
      const ownerId = productOwner.get(str(row.product_id)) ?? "";
      const organizerId = resolveOrgKey(userSingleOrganizer.get(ownerId) ?? "");
      addCurrencyAmount(salesCurrent, cur, amount);
      addCurrencyAmount(shopSalesCurrent, cur, amount);
      addToOrganizerMoney(organizerId, "salesByCurrency", cur, amount);
    }
  }
  for (const row of productOrdersPair[1].rows) {
    previousShopOrdersCount += 1;
    const amount = Number(row.total_amount ?? 0);
    if (Number.isFinite(amount) && amount > 0) {
      const cur = currencyOf(row);
      addCurrencyAmount(salesPrevious, cur, amount);
      addCurrencyAmount(shopSalesPrevious, cur, amount);
    }
  }

  // --- Bookings: reservations + rental bookings ---
  let reservationsCount = 0;
  let previousReservationsCount = 0;
  for (const row of reservationsPair[0].rows) {
    if (str(row.status).toLowerCase() === "cancelled") continue;
    reservationsCount += 1;
    organizerRow(resolveOrgKey(str(row.organizer_id))).bookingsCount += 1;
  }
  for (const row of reservationsPair[1].rows) {
    if (str(row.status).toLowerCase() === "cancelled") continue;
    previousReservationsCount += 1;
  }

  for (const row of rentalBookingsCurrent) {
    const organizerId = resolveOrgKey(businessOrganizer.get(str(row.business_id)) ?? "");
    organizerRow(organizerId).bookingsCount += 1;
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
      const organizerId = resolveOrgKey(str(row.organizer_id));
      addToOrganizerMoney(organizerId, "rentalRevenueByCurrency", currencyOf(row), signed);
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
    const organizerId = resolveOrgKey(eventOrganizer.get(ticketEvent.get(str(row.ticket_id)) ?? "") ?? "");
    const entry = organizerRow(organizerId);
    entry.ticketsQuantity += safeQty;
    if (Number.isFinite(amount) && amount !== 0) {
      addToOrganizerMoney(organizerId, "ticketsRevenueByCurrency", currencyOf(row), amount);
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
    const organizerId = resolveOrgKey(fundraiserOrganizer.get(str(row.fundraiser_id)) ?? "");
    organizerRow(organizerId).donationsCount += 1;
    if (Number.isFinite(amount) && amount !== 0) {
      addToOrganizerMoney(organizerId, "donationsByCurrency", currencyOf(row), amount);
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
  const organizerIds = Array.from(organizerMap.keys()).filter((id) => id !== NO_ORGANIZER_ID);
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
      name:
        row.id === NO_ORGANIZER_ID
          ? "No organizer"
          : organizerNames.get(row.id)?.trim() || row.name,
      salesByCurrency: row.salesByCurrency.sort((a, b) => b.amount - a.amount),
      ticketsRevenueByCurrency: row.ticketsRevenueByCurrency.sort((a, b) => b.amount - a.amount),
      donationsByCurrency: row.donationsByCurrency.sort((a, b) => b.amount - a.amount),
      rentalRevenueByCurrency: row.rentalRevenueByCurrency.sort((a, b) => b.amount - a.amount),
    }))
    .sort((a, b) => {
      if (a.id === NO_ORGANIZER_ID) return 1;
      if (b.id === NO_ORGANIZER_ID) return -1;
      const activity = (r: OrganizerAnalyticsRow) =>
        r.ordersCount + r.bookingsCount + r.ticketsQuantity + r.donationsCount;
      return activity(b) - activity(a);
    });

  const approximate =
    ordersPair[0].approximate || ordersPair[1].approximate ||
    posSalesPair[0].approximate || posSalesPair[1].approximate ||
    productOrdersPair[0].approximate || productOrdersPair[1].approximate ||
    reservationsPair[0].approximate || reservationsPair[1].approximate ||
    rentalBookingsPair[0].approximate || rentalBookingsPair[1].approximate ||
    rentalPaymentsPair[0].approximate || rentalPaymentsPair[1].approximate ||
    ticketOrdersPair[0].approximate || ticketOrdersPair[1].approximate ||
    donationsPair[0].approximate || donationsPair[1].approximate;

  // --- Platform growth series & top fundraisers (with real currencies) ---
  const donationDailySeries = createEmptyDailySeries(windows.currentDateKeys, "en");
  const donationDailyByKey = new Map(donationDailySeries.map((d) => [d.dateKey, d]));
  const platformSeries: PlatformGrowthPoint[] = donationDailySeries.map((d) => ({
    dateKey: d.dateKey,
    label: d.label,
    users: 0,
    organizers: 0,
    businesses: 0,
    events: 0,
    fundraisers: 0,
    donations: 0,
  }));
  const platformByKey = new Map(platformSeries.map((p) => [p.dateKey, p]));

  const bumpPlatform = (
    rows: Row[],
    field: "users" | "organizers" | "businesses" | "events" | "fundraisers"
  ) => {
    for (const r of rows) {
      const createdAt = str(r.created_at);
      if (!createdAt) continue;
      const key = getDateKeyInTimezone(createdAt, windows.timezone);
      const pt = platformByKey.get(key);
      if (pt) pt[field] += 1;
    }
  };

  bumpPlatform(profilesPair[0].rows, "users");
  bumpPlatform(organizersPair[0].rows, "organizers");
  bumpPlatform(businessesPair[0].rows, "businesses");
  bumpPlatform(eventsPair[0].rows, "events");
  bumpPlatform(fundraisersPair[0].rows, "fundraisers");

  for (const row of donationsPair[0].rows) {
    const createdAt = str(row.created_at);
    if (!createdAt) continue;
    const key = getDateKeyInTimezone(createdAt, windows.timezone);
    const pPt = platformByKey.get(key);
    if (pPt) pPt.donations += 1;
    const dPt = donationDailyByKey.get(key);
    const amount = Number(row.amount ?? 0);
    if (dPt) {
      dPt.count += 1;
      if (Number.isFinite(amount) && amount > 0) {
        addCurrencyAmount(dPt.amountsByCurrency, currencyOf(row), amount);
      }
    }
  }

  const topFundList = ((topFundraisersRes.data ?? []) as unknown) as Array<{
    id: string;
    title: string | null;
    goal: number | null;
    raised: number | null;
  }>;
  const topFundIds = topFundList.map((f) => f.id);
  const topFundCurrencies = new Map<string, Map<string, number>>();
  if (topFundIds.length > 0) {
    const { data: fundDonRows } = await admin
      .from("donations")
      .select("fundraiser_id, amount, currency")
      .in("fundraiser_id", topFundIds)
      .in("status", COUNTED_DONATION_STATUSES);
    for (const d of ((fundDonRows ?? []) as unknown) as Row[]) {
      const fid = str(d.fundraiser_id);
      const amt = Number(d.amount ?? 0);
      if (!fid || !Number.isFinite(amt) || amt <= 0) continue;
      const cur = currencyOf(d);
      const map = topFundCurrencies.get(fid) ?? new Map<string, number>();
      map.set(cur, (map.get(cur) ?? 0) + amt);
      topFundCurrencies.set(fid, map);
    }
  }
  const topFundraisers: AdminTopFundraiser[] = topFundList.map((f) => {
    const map = topFundCurrencies.get(f.id);
    const raisedByCurrency = map
      ? Array.from(map.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([currency, amount]) => ({ currency, amount }))
      : [];
    return {
      id: f.id,
      title: f.title || "Untitled campaign",
      goal: f.goal == null ? null : Number(f.goal),
      raisedByCurrency,
    };
  });

  const totalOrganizersCount = totalOrgsRes.count ?? 0;
  const activeOrganizersCount = organizers.filter((o) => o.id !== NO_ORGANIZER_ID).length;
  const inactiveOrganizersCount = Math.max(0, totalOrganizersCount - activeOrganizersCount);

  return {
    periodDays,
    timezone: windows.timezone,
    currentStartDateKey: windows.currentStartDateKey,
    currentEndDateKey: windows.currentEndDateKey,
    approximate,
    salesByCurrency: mergeCurrencyComparisons(salesCurrent, salesPrevious),
    orderSalesByCurrency: mergeCurrencyComparisons(orderSalesCurrent, orderSalesPrevious),
    posSalesByCurrency: mergeCurrencyComparisons(posSalesCurrent, posSalesPrevious),
    shopSalesByCurrency: mergeCurrencyComparisons(shopSalesCurrent, shopSalesPrevious),
    ordersCount,
    previousOrdersCount,
    paidOrdersCount,
    previousPaidOrdersCount,
    posSalesCount,
    previousPosSalesCount,
    shopOrdersCount,
    previousShopOrdersCount,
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
    totalOrganizersCount,
    activeOrganizersCount,
    inactiveOrganizersCount,
    newUsersCount: profilesPair[0].rows.length,
    previousNewUsersCount: profilesPair[1].rows.length,
    newOrganizersCount: organizersPair[0].rows.length,
    previousNewOrganizersCount: organizersPair[1].rows.length,
    newBusinessesCount: businessesPair[0].rows.length,
    previousNewBusinessesCount: businessesPair[1].rows.length,
    newEventsCount: eventsPair[0].rows.length,
    previousNewEventsCount: eventsPair[1].rows.length,
    newFundraisersCount: fundraisersPair[0].rows.length,
    previousNewFundraisersCount: fundraisersPair[1].rows.length,
    newProductsCount: productsPair[0].rows.length,
    previousNewProductsCount: productsPair[1].rows.length,
    platformSeries,
    donationDailySeries,
    topFundraisers,
  };
}
