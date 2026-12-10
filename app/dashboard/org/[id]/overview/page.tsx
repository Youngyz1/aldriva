/**
 * app/dashboard/org/[id]/overview/page.tsx
 *
 * Canonical Organizer Overview v2.
 * Category-agnostic, capability-driven dashboard driven by resolveOverviewModules.
 * Replaces hardcoded stat cards with a "what needs my attention today" operational screen.
 *
 * Gated to entity roles: owner, admin, manager, editor, finance, viewer.
 * Action links are restricted to canManage roles (owner, admin, manager).
 * Resilient against missing migration 174 columns.
 */

import React from "react";
import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { getCurrentUser } from "@/lib/auth";
import { checkTenantAccess, type EntityRole } from "@/lib/entity-auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { getCapabilitiesForBusiness } from "@/lib/business-taxonomy";
import { resolveStorefrontFeatures, getBuiltStorefrontFeatures } from "@/lib/storefront-features";
import { getFlagshipTemplate } from "@/lib/website-template-v2";
import { getApprovalState } from "@/lib/business-approval";
import { resolveOrderSchedule, resolveTodayHours, hoursBadgeState } from "@/lib/website-hours";
import { normalizeContent } from "@/lib/website-content";
import { getStartOfTodayInTimezone, isTodayInTimezone, DEFAULT_SITE_TIMEZONE, resolveSiteTimezone } from "@/lib/date-timezone";
import { computeOrderOverdue } from "@/lib/order-overdue";
import { resolveOverviewModules, shouldShowInvitationAction } from "@/lib/overview-resolver";
import {
  classifyOrganizerDashboardTypes,
  isOrganizerDashboardBusiness,
} from "@/lib/organizer-dashboard-classifier";
import { resolveActiveBusiness, getActiveBusinessCookieName } from "@/lib/active-business";
import { CreateInvitationButton } from "@/components/events/CreateInvitationButton";
import { OverviewShell } from "@/components/dashboard/overview/OverviewShell";
import { EntityHeader } from "@/components/dashboard/overview/EntityHeader";
import { AttentionCard } from "@/components/dashboard/overview/AttentionCard";
import { SetupBanner } from "@/components/dashboard/overview/SetupBanner";
import { StatCard } from "@/components/dashboard/overview/StatCard";
import { SalesAnalyticsSection } from "@/components/dashboard/overview/SalesAnalyticsSection";
import { Overview } from "@/components/dashboard/overview/Overview";
import { QuickActions } from "@/components/dashboard/overview/QuickActions";
import { CapabilityOverviewSections } from "@/components/dashboard/overview/CapabilityOverviewSections";
import { parsePeriodSearchParams, resolvePeriodRange, type PeriodRange } from "@/lib/dashboard/date-range";
import type { OverviewCounts, RecentOrderSummary, RecentEventSummary, AttentionItem, QuickActionItem, SetupChecklistItem, CurrencySalesBreakdown, CurrencyTotal } from "@/lib/overview-types";

const ALLOWED_ROLES: EntityRole[] = [
  "owner",
  "admin",
  "manager",
  "editor",
  "finance",
  "viewer",
];

interface SalesAnalyticsOrderRow {
  created_at: string;
  total_amount: number | string | null;
  currency: string | null;
  status: string;
  payment_status: string | null;
}

interface FoodPeriodOrderRow {
  created_at: string;
  total_amount: number | string | null;
  currency: string | null;
  status: string;
  payment_status: string | null;
}

interface ScopedActiveOrderRow {
  id: string;
  status: string;
  created_at: string;
  estimated_ready_at?: string | null;
  fulfilment_type?: string | null;
}

function getDateParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
  };
}

function getRecentLocalDateKeys(now: Date, timezone: string, count: number) {
  const { year, month, day } = getDateParts(now, timezone);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1, day - count + index + 1));
    return date.toISOString().slice(0, 10);
  });
}

function getPreviousPeriodRange(range: PeriodRange): { from: Date; to: Date; fromIso: string; toIso: string } {
  const duration = range.to.getTime() - range.from.getTime() + 1;
  const to = new Date(range.from.getTime() - 1);
  const from = new Date(to.getTime() - duration + 1);
  return { from, to, fromIso: from.toISOString(), toIso: to.toISOString() };
}

function getPeriodBucketIndex(timestampMs: number, from: Date, to: Date, bucketCount = 7): number {
  const startMs = from.getTime();
  const spanMs = Math.max(1, to.getTime() - startMs + 1);
  const raw = Math.floor(((timestampMs - startMs) / spanMs) * bucketCount);
  return Math.min(bucketCount - 1, Math.max(0, raw));
}

export default async function OrgOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id: organizerId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const access = await checkTenantAccess(user.id, organizerId, ALLOWED_ROLES);
  if (!access.hasAccess) {
    return notFound();
  }
  const tOverview = await getTranslations("Overview");

  const supabase = createSupabaseAdmin();

  // 1. Core Tenant & Business Info
  const [
    { data: org },
    { data: businesses },
    { data: websites },
  ] = await Promise.all([
    supabase
      .from("organizers")
      .select("id, name, slug, follower_offset, events_offset, average_rating, review_count")
      .eq("id", organizerId)
      .maybeSingle(),
    supabase
      .from("businesses")
      .select("id, name, slug, status, industry, category, business_type, offerings, logo, country, created_at")
      .eq("organizer_id", organizerId),
    supabase
      .from("tenant_websites")
      .select("id, slug, status, metadata, created_at")
      .eq("tenant_id", organizerId),
  ]);

  if (!org) return notFound();

  const eligibleBusinesses = (businesses ?? []).filter(isOrganizerDashboardBusiness);
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const queryBusinessId = typeof resolvedSearchParams.business === "string" ? resolvedSearchParams.business : null;
  const cookieStore = await cookies();
  const cookieBusinessId = cookieStore.get(getActiveBusinessCookieName(organizerId))?.value ?? null;
  const primaryBusiness = resolveActiveBusiness(eligibleBusinesses, {
    searchParamBusinessId: queryBusinessId,
    cookieBusinessId,
  });
  const primaryWebsite = (websites && websites.length > 0)
    ? [...websites].sort((a, b) =>
        String((a as { created_at?: unknown }).created_at ?? "").localeCompare(
          String((b as { created_at?: unknown }).created_at ?? "")
        )
      )[0]
    : null;

  // Fetch website content for hours. Canonical source:
  // website_content.content.hours (live). The unpublished draft is read too,
  // so hours saved in Settings/the builder show an honest state before publish.
  let websiteHoursValue: unknown = null;
  let draftHoursValue: unknown = null;
  if (primaryWebsite?.id) {
    const [{ data: contentRow }, { data: draftRow }] = await Promise.all([
      supabase
        .from("website_content")
        .select("content")
        .eq("website_id", primaryWebsite.id)
        .maybeSingle(),
      supabase
        .from("website_content_drafts")
        .select("content")
        .eq("website_id", primaryWebsite.id)
        .maybeSingle(),
    ]);
    if (contentRow?.content) {
      const contentDoc = normalizeContent(contentRow.content);
      websiteHoursValue = contentDoc.hours ?? null;
    }
    if (draftRow?.content) {
      const draftDoc = normalizeContent(draftRow.content);
      draftHoursValue = draftDoc.hours ?? null;
    }
  }

  // 2. Resolve the site timezone. Country is not a reliable timezone source.
  let siteTimezone = DEFAULT_SITE_TIMEZONE;
  if (primaryWebsite?.metadata && typeof primaryWebsite.metadata === "object") {
    const meta = primaryWebsite.metadata as Record<string, unknown>;
    siteTimezone = resolveSiteTimezone(meta.timezone, DEFAULT_SITE_TIMEZONE);
  }

  const capabilities = primaryBusiness
    ? getCapabilitiesForBusiness(
        primaryBusiness.industry || "",
        primaryBusiness.category || "",
        primaryBusiness.business_type || ""
      )
    : [];

  // 3. Approval State
  const approvalState = businesses && businesses.length > 0
    ? getApprovalState(businesses.map((b) => b.status as string))
    : "none";

  // 4. Check for Unpublished Draft Changes
  let hasUnpublishedChanges = false;
  if (primaryWebsite?.id) {
    const { data: draftContent } = await supabase
      .from("website_content_drafts")
      .select("version, updated_at")
      .eq("website_id", primaryWebsite.id)
      .maybeSingle();

    if (draftContent) {
      hasUnpublishedChanges = true;
    }
  }

  // 5. Calculate Today Start in Site Timezone
  const now = new Date();
  const periodValue = parsePeriodSearchParams(resolvedSearchParams);
  const periodRange = resolvePeriodRange(
    periodValue.kind,
    siteTimezone,
    periodValue.from,
    periodValue.to,
    now
  );
  const previousPeriodRange = getPreviousPeriodRange(periodRange);
  const startOfToday = getStartOfTodayInTimezone(siteTimezone, now);
  const startOfTodayIso = startOfToday.toISOString();

  // Sales visuals use only the selected business and its organizer. The query
  // window is deliberately wider than seven local days to cover timezone edge
  // offsets; rows are trimmed to the seven local calendar dates below.
  const supportsSalesAnalytics = (capabilities as readonly string[]).some((capability) =>
    ["ORDERS", "ONLINE_ORDERING", "MENU"].includes(capability)
  );
  const hasFoodOrderCapability = (capabilities as readonly string[]).some((capability) =>
    ["ORDERS", "ONLINE_ORDERING"].includes(capability)
  );
  let salesAnalyticsRows: SalesAnalyticsOrderRow[] | null = null;
  if (primaryBusiness?.id && supportsSalesAnalytics) {
    salesAnalyticsRows = [];
    const pageSize = 500;
    const queryStart = new Date(now.getTime() - 10 * 86_400_000).toISOString();
    let startRow = 0;

    try {
      while (true) {
        const { data, error } = await supabase
          .from("orders")
          .select("created_at, total_amount, currency, status, payment_status")
          .eq("organizer_id", organizerId)
          .eq("business_id", primaryBusiness.id)
          .gte("created_at", queryStart)
          .lte("created_at", now.toISOString())
          .neq("status", "cancelled")
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(startRow, startRow + pageSize - 1);

        if (error) throw error;
        const rows = (data ?? []) as SalesAnalyticsOrderRow[];
        salesAnalyticsRows.push(...rows);
        if (rows.length < pageSize) break;
        startRow += pageSize;
      }
    } catch (salesAnalyticsError) {
      console.error("[OrgOverviewPage] Non-fatal sales analytics fetch failure:", salesAnalyticsError);
      salesAnalyticsRows = null;
    }
  }

  // 6. Orders Queries (using migration 174 composite index: organizer_id, status, created_at DESC)
  let pendingOrdersCount = 0;
  let overdueOrdersCount = 0;
  let ordersTodayCount = 0;
  let salesTodayTotal = 0;
  let paidTodayTotal = 0;
  let toCollectTodayTotal = 0;
  let salesTodayByCurrency: CurrencySalesBreakdown[] = [];
  let recentOrders: RecentOrderSummary[] = [];
  let orderCurrency = "USD";
  let activeOrdersForFood: ScopedActiveOrderRow[] = [];

  // Attempt fetch with migration 174 columns, fallback gracefully if not applied
  try {
    const [
      activeOrdersRes,
      todayOrdersRes,
      recentOrdersRes,
    ] = await Promise.all([
      // Active orders: pending, accepted, preparing
      supabase
        .from("orders")
        .select("id, status, created_at, estimated_ready_at")
        .eq("organizer_id", organizerId)
        .eq("business_id", primaryBusiness?.id ?? "")
        .in("status", ["pending", "accepted", "preparing"]),

      // Orders placed today in site timezone
      supabase
        .from("orders")
        .select("id, total_amount, status, payment_status, currency, created_at")
        .eq("organizer_id", organizerId)
        .eq("business_id", primaryBusiness?.id ?? "")
        .gte("created_at", startOfTodayIso)
        .neq("status", "cancelled"),

      // Recent 5 orders for list widget
      supabase
        .from("orders")
        .select("id, order_number, customer_name, total_amount, currency, status, created_at, fulfilment_type")
        .eq("organizer_id", organizerId)
        .eq("business_id", primaryBusiness?.id ?? "")
        .order("created_at", { ascending: false })
        .limit(5),
    ]);

    // If activeOrdersRes errored due to missing column (e.g. estimated_ready_at), run fallback
    if (activeOrdersRes.error) {
      const { data: fallbackActive } = await supabase
        .from("orders")
        .select("id, status, created_at")
        .eq("organizer_id", organizerId)
        .eq("business_id", primaryBusiness?.id ?? "")
        .in("status", ["pending", "accepted", "preparing"]);

      const rows = (fallbackActive ?? []) as ScopedActiveOrderRow[];
      activeOrdersForFood = rows;
      pendingOrdersCount = rows.filter((r) => r.status === "pending").length;
      overdueOrdersCount = rows.filter((r) => {
        const res = computeOrderOverdue({ status: r.status, created_at: r.created_at, estimated_ready_at: null }, now);
        return res.isOverdue;
      }).length;
    } else {
      const rows = (activeOrdersRes.data ?? []) as ScopedActiveOrderRow[];
      activeOrdersForFood = rows;
      pendingOrdersCount = rows.filter((r) => r.status === "pending").length;
      overdueOrdersCount = rows.filter((r) => {
        const res = computeOrderOverdue({
          status: r.status,
          created_at: r.created_at,
          estimated_ready_at: r.estimated_ready_at,
        }, now);
        return res.isOverdue;
      }).length;
    }

    if (todayOrdersRes.data) {
      // Filter precisely by isTodayInTimezone to ensure exact midnight-to-midnight boundary
      const validToday = todayOrdersRes.data.filter((o) =>
        isTodayInTimezone(o.created_at, siteTimezone, now)
      );
      ordersTodayCount = validToday.length;

      const todaySales = new Map<string, CurrencySalesBreakdown>();
      for (const order of validToday) {
        const currency = String(order.currency || "USD").trim().toUpperCase();
        const amount = Number(order.total_amount || 0);
        const totals = todaySales.get(currency) ?? { currency, total: 0, paid: 0, toCollect: 0 };
        totals.total += amount;
        if (order.payment_status === "paid") totals.paid += amount;
        else totals.toCollect += amount;
        todaySales.set(currency, totals);
      }
      salesTodayByCurrency = Array.from(todaySales.values()).sort((a, b) =>
        a.currency.localeCompare(b.currency)
      );
      if (salesTodayByCurrency.length === 1) {
        const totals = salesTodayByCurrency[0];
        orderCurrency = totals.currency;
        salesTodayTotal = totals.total;
        paidTodayTotal = totals.paid;
        toCollectTodayTotal = totals.toCollect;
      }
    }

    if (recentOrdersRes.data) {
      recentOrders = recentOrdersRes.data.map((o) => ({
        id: o.id,
        orderNumber: o.order_number,
        customerName: o.customer_name,
        totalAmount: Number(o.total_amount || 0),
        currency: o.currency || "USD",
        status: o.status,
        createdAt: o.created_at,
        fulfilmentType: o.fulfilment_type || "pickup",
      }));
    }
  } catch (ordersErr) {
    console.error("[OrgOverviewPage] Non-fatal orders fetch failure:", ordersErr);
  }

  let foodMetricOrderRows: FoodPeriodOrderRow[] | null = null;
  if (primaryBusiness?.id && hasFoodOrderCapability) {
    foodMetricOrderRows = [];
    const pageSize = 500;
    let startRow = 0;
    try {
      while (true) {
        const { data, error } = await supabase
          .from("orders")
          .select("created_at, total_amount, currency, status, payment_status")
          .eq("organizer_id", organizerId)
          .eq("business_id", primaryBusiness.id)
          .gte("created_at", previousPeriodRange.fromIso)
          .lte("created_at", periodRange.toIso)
          .neq("status", "cancelled")
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(startRow, startRow + pageSize - 1);

        if (error) throw error;
        const rows = (data ?? []) as FoodPeriodOrderRow[];
        foodMetricOrderRows.push(...rows);
        if (rows.length < pageSize) break;
        startRow += pageSize;
      }
    } catch (foodMetricsError) {
      console.error("[OrgOverviewPage] Non-fatal food period metrics fetch failure:", foodMetricsError);
      foodMetricOrderRows = null;
    }
  }

  let foodSalesMetrics: Array<{ currency: string; current: number; previous: number; series: number[] }> | null = null;
  let foodAverageMetrics: Array<{ currency: string; current: number; previous: number; series: number[] }> | null = null;
  let foodOrderMetrics: { current: number; previous: number; series: number[] } | null = null;
  if (foodMetricOrderRows) {
    const bucketCount = 7;
    const aggregateOrders = (from: Date, to: Date) => {
      const values = new Map<string, { sales: number; count: number; salesBuckets: number[]; countBuckets: number[] }>();
      let count = 0;
      const countBuckets = Array(bucketCount).fill(0) as number[];
      for (const order of foodMetricOrderRows ?? []) {
        const createdAt = new Date(order.created_at).getTime();
        if (!Number.isFinite(createdAt) || createdAt < from.getTime() || createdAt > to.getTime()) continue;
        if (order.status === "cancelled") continue;
        const bucket = getPeriodBucketIndex(createdAt, from, to, bucketCount);
        count += 1;
        countBuckets[bucket] += 1;
        if (order.payment_status === "refunded") continue;
        const currency = String(order.currency || "USD").trim().toUpperCase();
        const amount = Number(order.total_amount ?? 0);
        if (!Number.isFinite(amount)) continue;
        const value = values.get(currency) ?? {
          sales: 0,
          count: 0,
          salesBuckets: Array(bucketCount).fill(0) as number[],
          countBuckets: Array(bucketCount).fill(0) as number[],
        };
        value.sales += amount;
        value.count += 1;
        value.salesBuckets[bucket] += amount;
        value.countBuckets[bucket] += 1;
        values.set(currency, value);
      }
      return { values, count, countBuckets };
    };
    const current = aggregateOrders(periodRange.from, periodRange.to);
    const previous = aggregateOrders(previousPeriodRange.from, previousPeriodRange.to);
    const currencies = Array.from(new Set([
      ...current.values.keys(),
      ...previous.values.keys(),
    ])).sort((a, b) => a.localeCompare(b));
    foodSalesMetrics = currencies.map((currency) => ({
      currency,
      current: current.values.get(currency)?.sales ?? 0,
      previous: previous.values.get(currency)?.sales ?? 0,
      series: current.values.get(currency)?.salesBuckets ?? Array(bucketCount).fill(0) as number[],
    }));
    foodAverageMetrics = currencies
      .filter((currency) => (current.values.get(currency)?.count ?? 0) > 0 || (previous.values.get(currency)?.count ?? 0) > 0)
      .map((currency) => {
        const currentValue = current.values.get(currency);
        const previousValue = previous.values.get(currency);
        const series = Array.from({ length: bucketCount }, (_, i) => {
          const c = currentValue?.countBuckets[i] ?? 0;
          const s = currentValue?.salesBuckets[i] ?? 0;
          return c > 0 ? s / c : 0;
        });
        return {
          currency,
          current: currentValue && currentValue.count > 0 ? currentValue.sales / currentValue.count : 0,
          previous: previousValue && previousValue.count > 0 ? previousValue.sales / previousValue.count : 0,
          series,
        };
      });
    foodOrderMetrics = {
      current: current.count,
      previous: previous.count,
      series: current.countBuckets,
    };
  }

  const salesAnalyticsDays = getRecentLocalDateKeys(now, siteTimezone, 7);
  let salesAnalyticsData: {
    days: string[];
    salesByCurrency: Array<{ currency: string; values: number[] }>;
    ordersByHour: number[][];
    orderCount: number;
  } | null = null;

  if (salesAnalyticsRows) {
    const dayIndex = new Map(salesAnalyticsDays.map((date, index) => [date, index]));
    const dateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: siteTimezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    const hourlyOrders = Array.from({ length: 24 }, () => Array(7).fill(0) as number[]);
    const salesByCurrency = new Map<string, number[]>();
    let orderCount = 0;

    for (const order of salesAnalyticsRows) {
      const createdAt = new Date(order.created_at);
      if (!Number.isFinite(createdAt.getTime())) continue;
      const parts = Object.fromEntries(
        dateTimeFormatter.formatToParts(createdAt).map((part) => [part.type, part.value])
      );
      const localDate = `${parts.year}-${parts.month}-${parts.day}`;
      const index = dayIndex.get(localDate);
      if (index === undefined) continue;

      const hour = Number(parts.hour) % 24;
      hourlyOrders[hour][index] += 1;
      orderCount += 1;

      if (order.payment_status === "refunded") continue;
      const currency = String(order.currency || "USD").trim().toUpperCase();
      const values = salesByCurrency.get(currency) ?? Array(7).fill(0) as number[];
      values[index] += Number(order.total_amount || 0);
      salesByCurrency.set(currency, values);
    }

    salesAnalyticsData = {
      days: salesAnalyticsDays,
      salesByCurrency: Array.from(salesByCurrency, ([currency, values]) => ({ currency, values }))
        .sort((a, b) => a.currency.localeCompare(b.currency)),
      ordersByHour: hourlyOrders,
      orderCount,
    };
  }

  const offerings = (primaryBusiness?.offerings && Array.isArray(primaryBusiness.offerings))
    ? primaryBusiness.offerings
    : [];

  // 6b. Reservation Head Counts (Phase 7). Cheap indexed reads scoped by
  // organizer_id: pending exact count + upcoming-today rows. Without
  // migration 176 every query errors and the widget is omitted (never crash).
  let pendingReservationsCount = 0;
  let reservationsTodayCount = 0;
  let hasAnyReservationRow = false;
  try {
    const [
      pendingRes,
      todayRes,
      anyRes,
    ] = await Promise.all([
      supabase
        .from("reservations")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", organizerId)
        .eq("business_id", primaryBusiness?.id ?? "")
        .eq("booking_type", "table")
        .eq("status", "pending"),
      supabase
        .from("reservations")
        .select("id, starts_at")
        .eq("organizer_id", organizerId)
        .eq("business_id", primaryBusiness?.id ?? "")
        .eq("booking_type", "table")
        .in("status", ["pending", "confirmed"])
        .gte("starts_at", startOfTodayIso)
        .limit(200),
      supabase
        .from("reservations")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", organizerId)
        .eq("business_id", primaryBusiness?.id ?? "")
        .eq("booking_type", "table")
        .limit(1),
    ]);

    if (!pendingRes.error) {
      pendingReservationsCount = pendingRes.count ?? 0;
    }
    if (!todayRes.error && todayRes.data) {
      reservationsTodayCount = todayRes.data.filter((o) =>
        isTodayInTimezone(
          (o as { starts_at?: string }).starts_at ?? "",
          siteTimezone,
          now
        )
      ).length;
    }
    if (!anyRes.error) {
      hasAnyReservationRow = (anyRes.count ?? 0) > 0;
    }
  } catch (reservationsErr) {
    console.error("[OrgOverviewPage] Non-fatal reservations fetch failure:", reservationsErr);
  }

  // Reservations module visibility mirrors the sidebar rule: capability +
  // offering, or rows exist. Without migration 176 all counts stay zero and
  // the widget stays hidden. Table reservations only (booking_type='table')
  // — general/appointment bookings have their own Bookings page and never
  // trigger this widget.
  const hasReservationsCapability =
    (capabilities as readonly string[]).includes("RESERVATIONS") ||
    (capabilities as readonly string[]).includes("TABLES");
  const hasReservationsModule =
    (hasReservationsCapability && offerings.includes("table_reservations")) ||
    pendingReservationsCount > 0 ||
    reservationsTodayCount > 0 ||
    hasAnyReservationRow;

  const showOrdersOrReservationsOverview =
    Boolean(primaryBusiness) && (hasFoodOrderCapability || hasReservationsModule);

  let foodReservationMetrics: { current: number; previous: number; series: number[] } | null = null;
  if (primaryBusiness?.id && hasReservationsModule) {
    try {
      const bucketCount = 7;
      const baseReservationQuery = (fromIso: string, toIso: string, head: boolean) => supabase
        .from("reservations")
        .select(head ? "id" : "starts_at", { count: "exact", head })
        .eq("organizer_id", organizerId)
        .eq("business_id", primaryBusiness.id)
        .eq("booking_type", "table")
        .in("status", ["pending", "confirmed", "seated", "completed", "no_show"])
        .gte("starts_at", fromIso)
        .lte("starts_at", toIso);
      const [currentReservationResult, previousReservationResult] = await Promise.all([
        baseReservationQuery(periodRange.fromIso, periodRange.toIso, false).limit(1000),
        baseReservationQuery(previousPeriodRange.fromIso, previousPeriodRange.toIso, true),
      ]);
      if (!currentReservationResult.error && !previousReservationResult.error) {
        const series = Array(bucketCount).fill(0) as number[];
        for (const row of currentReservationResult.data ?? []) {
          const ts = new Date((row as { starts_at?: string }).starts_at ?? "").getTime();
          if (!Number.isFinite(ts)) continue;
          const bucket = getPeriodBucketIndex(ts, periodRange.from, periodRange.to, bucketCount);
          series[bucket] += 1;
        }
        foodReservationMetrics = {
          current: currentReservationResult.count ?? 0,
          previous: previousReservationResult.count ?? 0,
          series,
        };
      }
    } catch (reservationMetricError) {
      console.error("[OrgOverviewPage] Non-fatal reservation metrics fetch failure:", reservationMetricError);
    }
  }

  // 7. Menu & Service Counts
  const [
    { count: menuCount },
    { count: serviceCount },
  ] = await Promise.all([
    supabase
      .from("menu_items")
      .select("id", { count: "exact", head: true })
      .eq("organizer_id", organizerId),
    supabase
      .from("services")
      .select("id", { count: "exact", head: true })
      .eq("organizer_id", organizerId),
  ]);

  const menuItemCount = menuCount ?? 0;
  const serviceCountTotal = serviceCount ?? 0;

  // 7b. Rental setup-checklist signals (only queried for fleet-capable
  // orgs, mirroring the menu/service counts above being queried unconditionally
  // but used only when relevant).
  const hasFleetCapability = (capabilities as readonly string[]).some((c) =>
    ["VEHICLES", "VEHICLE_RENTAL"].includes(c)
  );
  let hasFleetVehicle = false;
  let hasVehicleCategoryRates = false;
  if (hasFleetCapability) {
    const [{ count: vehicleCount }, { count: ratedCategoryCount }] = await Promise.all([
      supabase
        .from("vehicles")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", organizerId)
        .eq("is_active", true),
      supabase
        .from("vehicle_categories")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", organizerId)
        .gt("daily_rate", 0),
    ]);
    hasFleetVehicle = (vehicleCount ?? 0) > 0;
    hasVehicleCategoryRates = (ratedCategoryCount ?? 0) > 0;
  }

  // 8. Event & Fundraiser Counts
  const [
    { count: eventCount, data: eventRows },
    { count: fundraiserCount, data: fundraiserRows },
  ] = await Promise.all([
    supabase.from("events").select("id, deleted_at", { count: "exact" }).eq("organizer_id", organizerId).is("deleted_at", null).limit(1),
    supabase.from("fundraisers").select("id, deleted_at", { count: "exact" }).eq("organizer_id", organizerId).is("deleted_at", null).limit(1),
  ]);

  let followerCount: number | null = null;
  let fundraisersData: Array<{ raised: number | string | null; currency: string | null }> = [];
  if (!showOrdersOrReservationsOverview) {
    const [{ count: loadedFollowerCount }, { data: loadedFundraisers }] = await Promise.all([
      supabase.from("organizer_follows").select("*", { count: "exact", head: true }).eq("organizer_id", organizerId),
      supabase.from("fundraisers").select("raised, currency").eq("organizer_id", organizerId).is("deleted_at", null),
    ]);
    followerCount = loadedFollowerCount ?? 0;
    fundraisersData = (loadedFundraisers ?? []) as typeof fundraisersData;
  }

  const organizerTypes = classifyOrganizerDashboardTypes({
    events: eventRows ?? [],
    fundraisers: fundraiserRows ?? [],
    businesses: businesses ?? [],
  });

  const totalEvents = (eventCount ?? 0) + (org.events_offset ?? 0);
  const totalFundraisers = fundraiserCount ?? 0;
  const totalFollowers = (followerCount ?? 0) + (org.follower_offset ?? 0);
  const raisedByCurrencyMap = new Map<string, number>();
  for (const fundraiser of fundraisersData ?? []) {
    const currency = String(fundraiser.currency || "USD").trim().toUpperCase();
    raisedByCurrencyMap.set(
      currency,
      (raisedByCurrencyMap.get(currency) ?? 0) + Number(fundraiser.raised || 0)
    );
  }
  const raisedByCurrency: CurrencyTotal[] = Array.from(raisedByCurrencyMap, ([currency, amount]) => ({
    currency,
    amount,
  })).sort((a, b) => a.currency.localeCompare(b.currency));
  const totalRaised = raisedByCurrency.length === 1 ? raisedByCurrency[0].amount : 0;

  // Augment capabilities from organizer type classification so pure events/
  // fundraising orgs get their overview sections even with no linked business.
  const augmentedCaps: string[] = [...(capabilities as string[])];
  if ((organizerTypes.hasEvents || totalEvents > 0) && !augmentedCaps.includes("EVENTS")) {
    augmentedCaps.push("EVENTS");
  }
  if ((organizerTypes.hasFundraisers || totalFundraisers > 0)) {
    if (!augmentedCaps.includes("FUNDRAISING")) augmentedCaps.push("FUNDRAISING");
    if (!augmentedCaps.includes("DONATIONS")) augmentedCaps.push("DONATIONS");
  }

  // Tickets count (only queried if totalEvents > 0 to avoid wasted joins)
  let ticketsSold = 0;
  let recentEventsList: RecentEventSummary[] = [];

  if (!showOrdersOrReservationsOverview && organizerTypes.hasEvents) {
    const { data: orgEvents } = await supabase
      .from("events")
      .select("id, title, slug, event_date, city")
      .eq("organizer_id", organizerId)
      .order("event_date", { ascending: false })
      .limit(5);

    if (orgEvents) {
      recentEventsList = orgEvents.map((e) => ({
        id: e.id,
        title: e.title,
        eventDate: e.event_date,
        city: e.city,
        slug: e.slug,
      }));

      const eventIds = orgEvents.map((e) => e.id);
      if (eventIds.length > 0) {
        const { data: ticketOrders } = await supabase
          .from("ticket_orders")
          .select("quantity")
          .in("event_id", eventIds)
          .in("status", ["valid", "used"]);

        ticketsSold = (ticketOrders ?? []).reduce(
          (sum, order) => sum + Number(order.quantity ?? 1),
          0
        );
      }
    }
  }

  // 9. Open/Closed Status Badge via lib/website-hours.ts
  // Live hours drive scheduling; draft-only hours mean "saved, not published".
  let isOpen = true;
  let hoursBadgeText = "Hours not configured";
  let foodStatusLabel = tOverview("foodOverview.hoursNotConfigured");
  let foodStatusTone: "open" | "closed" | "neutral" = "neutral";
  const hoursValue = websiteHoursValue;
  const hasDraftHours = draftHoursValue != null;

  if (hoursBadgeState(websiteHoursValue, draftHoursValue) === "saved-unpublished") {
    hoursBadgeText = "Hours saved, website not published";
    foodStatusLabel = tOverview("foodOverview.hoursSavedUnpublished");
  } else if (hoursValue) {
    const sched = resolveOrderSchedule(hoursValue, siteTimezone, now);
    const todayH = resolveTodayHours(hoursValue, siteTimezone, now);
    isOpen = sched.isOpen;
    foodStatusTone = sched.isOpen ? "open" : "closed";

    if (sched.isOpen) {
      if (todayH && todayH.close) {
        hoursBadgeText = `Open · Closes at ${todayH.close}`;
        foodStatusLabel = tOverview("foodOverview.openUntil", { time: todayH.close });
      } else {
        hoursBadgeText = "Open today";
        foodStatusLabel = tOverview("foodOverview.openToday");
      }
    } else {
      if (sched.nextOpenTime) {
        const dayLabel = sched.nextOpenDay ? ` ${sched.nextOpenDay}` : "";
        hoursBadgeText = `Closed · Opens${dayLabel} at ${sched.nextOpenTime}`;
        const weekdayLabels: Record<string, string> = {
          mon: tOverview("foodOverview.weekdays.mon"),
          tue: tOverview("foodOverview.weekdays.tue"),
          wed: tOverview("foodOverview.weekdays.wed"),
          thu: tOverview("foodOverview.weekdays.thu"),
          fri: tOverview("foodOverview.weekdays.fri"),
          sat: tOverview("foodOverview.weekdays.sat"),
          sun: tOverview("foodOverview.weekdays.sun"),
        };
        const localizedDay = sched.nextOpenDay ? weekdayLabels[sched.nextOpenDay] ?? "" : "";
        foodStatusLabel = tOverview("foodOverview.closedUntil", { day: localizedDay, time: sched.nextOpenTime });
      } else {
        hoursBadgeText = "Closed";
        foodStatusLabel = tOverview("foodOverview.closed");
      }
    }
  }

  // 10. Ordering / Payments Readiness
  const flagship = getFlagshipTemplate("restaurant-artisan", "2.0.0");
  const built = flagship ? getBuiltStorefrontFeatures(flagship) : {
    ordering: true,
    delivery: true,
    pickup: true,
    reservations: false,
    onlinePayment: true,
  };

  const featureRes = resolveStorefrontFeatures({
    capabilities,
    offerings,
    built,
    currency: orderCurrency,
    hasActiveDish: menuItemCount > 0,
  });

  const isOrderingReady = featureRes.status.ordering.status === "live";

  // 11. Compile Counts Object
  const counts: OverviewCounts = {
    pendingOrders: pendingOrdersCount,
    overdueOrders: overdueOrdersCount,
    pendingReservations: hasReservationsModule ? pendingReservationsCount : 0,
    reservationsToday: hasReservationsModule ? reservationsTodayCount : undefined,
    hasReservationsModule,
    ordersToday: ordersTodayCount,
    salesToday: salesTodayTotal,
    paidToday: paidTodayTotal,
    toCollectToday: toCollectTodayTotal,
    salesByCurrency: salesTodayByCurrency,
    currency: orderCurrency,
    siteTimezone,
    isOpen,
    hoursBadgeText,
    hasUnpublishedChanges,
    isSitePublished: primaryWebsite?.status === "published",
    websiteSlug: primaryWebsite?.slug ?? null,
    websiteId: primaryWebsite?.id ?? null,
    businessId: primaryBusiness?.id ?? null,
    menuItemCount,
    serviceCount: serviceCountTotal,
    hasLogo: Boolean(primaryBusiness?.logo),
    hasHours: Boolean(hoursValue) || hasDraftHours,
    hasOfferings: offerings.length > 0,
    isOrderingReady,
    hasFleetVehicle,
    hasVehicleCategoryRates,
    eventCount: totalEvents,
    fundraiserCount: totalFundraisers,
    followerCount: totalFollowers,
    ticketCount: ticketsSold,
    totalRaised,
    raisedByCurrency,
    averageRating: org.average_rating ? Number(org.average_rating) : null,
    reviewCount: org.review_count ?? 0,
    recentOrders,
    recentEvents: recentEventsList,
  };

  // 12. Pure View-Model Resolution
  const widgets = resolveOverviewModules({
    context: "organizer",
    organizerTypes,
    capabilities: augmentedCaps as typeof capabilities,
    offerings,
    features: {
      ordering: featureRes.ordering,
      delivery: featureRes.delivery,
      pickup: featureRes.pickup,
      reservations: featureRes.reservations,
      onlinePayment: featureRes.onlinePayment,
    },
    approvalState,
    counts,
    role: access.role,
  });

  const canManage = ["owner", "admin", "manager", "editor"].includes(access.role || "");

  // Widget payloads
  const attentionWidget = widgets.find((w) => w.id === "attention_strip");
  const attentionItems = (attentionWidget?.data as AttentionItem[]) || [];

  const checklistWidget = widgets.find((w) => w.id === "setup_checklist");
  const checklistData = checklistWidget?.data as { items?: SetupChecklistItem[] } | undefined;
  const checklistSteps = checklistData?.items || [];

  const actionsWidget = widgets.find((w) => w.id === "quick_actions");
  const quickActions = (actionsWidget?.data as QuickActionItem[]) || [];

  // Keep the existing invitation draft entry point alongside the role-gated
  // event creation action. View-only roles do not receive either action.
  const canCreateInvitations = shouldShowInvitationAction(widgets);

  // Hide create actions when the workspace already has content.
  const workspaceHasContent =
    (counts.eventCount ?? 0) > 0 ||
    (counts.fundraiserCount ?? 0) > 0 ||
    (counts.ordersToday ?? 0) > 0 ||
    (counts.serviceCount ?? 0) > 0 ||
    (counts.menuItemCount ?? 0) > 0;

  // Filter create actions when workspace has content.
  const visibleQuickActions = workspaceHasContent
    ? quickActions.filter((a) => !String((a as { id?: unknown }).id ?? "").startsWith("create_"))
    : quickActions;

  if (showOrdersOrReservationsOverview && primaryBusiness) {
    const overdueFoodOrders = hasFoodOrderCapability
      ? activeOrdersForFood
          .map((order) => ({
            order,
            result: computeOrderOverdue({
              status: order.status,
              created_at: order.created_at,
              estimated_ready_at: order.estimated_ready_at,
              fulfilment_type: order.fulfilment_type,
            }, now),
          }))
          .filter((entry) => entry.result.isOverdue)
      : [];
    const overdueFoodOrderIds = new Set(overdueFoodOrders.map((entry) => entry.order.id));
    const waitingFoodOrders = hasFoodOrderCapability
      ? activeOrdersForFood.filter((order) =>
          order.status === "pending" && !overdueFoodOrderIds.has(order.id)
        )
      : [];
    const foodAttentionItems: AttentionItem[] = [];
    if (overdueFoodOrders.length > 0) {
      const oldestMinutes = overdueFoodOrders.reduce(
        (oldest, entry) => Math.max(oldest, entry.result.minutesLate),
        0
      );
      const overdueDescription = oldestMinutes >= 24 * 60
        ? tOverview("foodOverview.oldestOverdueDays", { days: Math.ceil(oldestMinutes / (24 * 60)) })
        : tOverview("foodOverview.oldestOverdueHours", { hours: Math.max(1, Math.ceil(oldestMinutes / 60)) });
      foodAttentionItems.push({
        id: "food_overdue_orders",
        kind: "overdue_orders",
        title: tOverview("foodOverview.overdueOrdersTitle", { count: overdueFoodOrders.length }),
        description: overdueDescription,
        count: overdueFoodOrders.length,
        href: `/dashboard/org/${organizerId}/orders?business=${encodeURIComponent(primaryBusiness.id)}`,
        actionLabel: tOverview("foodOverview.reviewOrders"),
        priority: "high",
      });
    }
    if (waitingFoodOrders.length > 0) {
      foodAttentionItems.push({
        id: "food_pending_orders",
        kind: "pending_orders",
        title: tOverview("foodOverview.pendingOrdersTitle", { count: waitingFoodOrders.length }),
        count: waitingFoodOrders.length,
        href: `/dashboard/org/${organizerId}/orders?business=${encodeURIComponent(primaryBusiness.id)}`,
        actionLabel: tOverview("foodOverview.reviewOrders"),
        priority: "high",
      });
    }
    if (hasReservationsModule && pendingReservationsCount > 0) {
      foodAttentionItems.push({
        id: "food_pending_reservations",
        kind: "pending_reservations",
        title: tOverview("foodOverview.pendingReservationsTitle", { count: pendingReservationsCount }),
        count: pendingReservationsCount,
        href: `/dashboard/org/${organizerId}/reservations?business=${encodeURIComponent(primaryBusiness.id)}`,
        actionLabel: tOverview("foodOverview.reply"),
        priority: "high",
      });
    }
    const foodStatusAttention = attentionItems
      .filter((item) => !["pending_orders", "overdue_orders", "pending_reservations"].includes(item.kind))
      .map((item) => {
        if (item.kind === "approval_pending") return {
          ...item,
          title: tOverview("foodOverview.attention.approvalPendingTitle"),
          description: tOverview("foodOverview.attention.approvalPendingDescription"),
        };
        if (item.kind === "approval_rejected") return {
          ...item,
          title: tOverview("foodOverview.attention.approvalRejectedTitle"),
          description: tOverview("foodOverview.attention.approvalRejectedDescription"),
        };
        if (item.kind === "approval_archived") return {
          ...item,
          title: tOverview("foodOverview.attention.approvalArchivedTitle"),
          description: tOverview("foodOverview.attention.approvalArchivedDescription"),
        };
        if (item.kind === "unpublished_changes") return {
          ...item,
          title: tOverview("foodOverview.attention.unpublishedTitle"),
          description: tOverview("foodOverview.attention.unpublishedDescription"),
          actionLabel: tOverview(item.actionLabel === "Publish changes"
            ? "foodOverview.attention.publishChanges"
            : "foodOverview.attention.viewEditor"),
        };
        return item;
      });
    foodAttentionItems.push(...foodStatusAttention);

    const hasFoodOrdersFeature = hasFoodOrderCapability;
    const hasFoodMenuFeature = (capabilities as readonly string[]).includes("MENU");
    const hasFoodReservationsFeature = hasReservationsModule;
    const hasFoodKitchenFeature = hasFoodMenuFeature && hasFoodOrdersFeature;
    const hasFoodReviewsFeature = (capabilities as readonly string[]).includes("REVIEWS");
    const canAddDish = ["owner", "admin", "manager"].includes(access.role || "") && hasFoodMenuFeature;

    return (
      <OverviewShell
        workspaceName={org.name}
        wide
        header={
          <EntityHeader
            name={primaryBusiness.name}
            pageTitle={tOverview("title")}
            foodOverview
            statusBadge={foodStatusLabel}
            statusTone={foodStatusTone}
            currentPeriod={periodRange.kind}
            timezone={siteTimezone}
            from={periodValue.from}
            to={periodValue.to}
            refreshLabel={tOverview("foodOverview.refreshOverview")}
            primaryAction={canAddDish ? {
              href: "/dashboard/org/" + organizerId + "/menu",
              label: tOverview("foodOverview.addDish"),
            } : undefined}
          />
        }
      >
        <div className="px-4 pb-8 sm:px-6 lg:px-8">
          <Overview
            organizerId={organizerId}
            businessId={primaryBusiness.id}
            businessName={primaryBusiness.name}
            timezone={siteTimezone}
            attentionItems={foodAttentionItems}
            hasOrdersFeature={hasFoodOrdersFeature}
            hasReservationsFeature={hasFoodReservationsFeature}
            hasMenuFeature={hasFoodMenuFeature}
            hasKitchenFeature={hasFoodKitchenFeature}
            hasReviewsFeature={hasFoodReviewsFeature}
            canEditWebsite={canManage}
            websiteSlug={primaryWebsite?.slug ?? null}
            websitePublished={primaryWebsite?.status === "published"}
            salesMetrics={foodSalesMetrics}
            averageMetrics={foodAverageMetrics}
            orderMetrics={foodOrderMetrics}
            reservationMetrics={foodReservationMetrics}
            days={salesAnalyticsData?.days ?? salesAnalyticsDays}
            salesByCurrency={salesAnalyticsData?.salesByCurrency ?? []}
            ordersByHour={salesAnalyticsData?.ordersByHour ?? Array.from({ length: 24 }, () => Array(7).fill(0) as number[])}
            orderCount={salesAnalyticsData?.orderCount ?? 0}
            analyticsAvailable={salesAnalyticsData !== null}
            recentOrders={recentOrders}
          />
        </div>
      </OverviewShell>
    );
  }

  return (
    <OverviewShell
      workspaceName={org.name}
      wide
      header={
        <EntityHeader
          name={primaryBusiness?.name ?? org.name}
          pageTitle={tOverview("title")}
          statusBadge={primaryBusiness ? foodStatusLabel : undefined}
          statusTone={primaryBusiness ? foodStatusTone : "neutral"}
          currentPeriod={periodRange.kind}
          timezone={siteTimezone}
          from={periodValue.from}
          to={periodValue.to}
          refreshLabel={tOverview("foodOverview.refreshOverview")}
        />
      }
    >
      <div className="space-y-6 px-4 pb-8 sm:px-6 lg:px-8">
      {/* 1. Needs Attention */}
      {attentionItems.length > 0 && (
        <AttentionCard
          items={attentionItems}
          organizerId={organizerId}
        />
      )}

      {/* 2. Setup Checklist (Slim Banner) */}
      <SetupBanner steps={checklistSteps} organizerId={organizerId} />

{/* 3. Top Summary Row — only cards relevant to enabled capabilities */}
        {(() => {
          const hasCommerce = augmentedCaps.some((c: string) =>
            ["ORDERS", "ONLINE_ORDERING", "MENU"].includes(c)
          ) || (augmentedCaps.some((c: string) =>
            ["VEHICLES", "VEHICLE_RENTAL"].includes(c)
          ) ? organizerTypes.hasBusiness && augmentedCaps.some((c: string) =>
            ["ORDERS", "ONLINE_ORDERING", "MENU"].includes(c)
          ) : organizerTypes.hasBusiness);
          const hasBookingsCap = augmentedCaps.some((c: string) =>
            ["BOOKINGS", "APPOINTMENTS", "RESERVATIONS", "TABLES"].includes(c)
          );
          const hasFleetCap = augmentedCaps.some((c: string) =>
            ["VEHICLES", "VEHICLE_RENTAL"].includes(c)
          );
          // Fleet orgs only show Gross Sales/Orders if they have ordering capabilities
          const effectiveHasCommerce = hasFleetCap
            ? augmentedCaps.some((c: string) =>
                ["ORDERS", "ONLINE_ORDERING", "MENU"].includes(c)
              )
            : hasCommerce;
          const cards = [];
        if (effectiveHasCommerce) {
          const sales = counts.salesByCurrency?.length
            ? counts.salesByCurrency
            : [{ currency: counts.currency || "USD", total: counts.salesToday ?? 0 }];
          cards.push(...sales.map((entry) => (
            <StatCard
              key={`sales-${entry.currency}`}
              label={tOverview("grossSalesCurrency", { currency: entry.currency })}
              value={entry.total}
              format="money"
              currency={entry.currency}
              href={`/dashboard/org/${organizerId}/orders`}
            />
          )));
          cards.push(
            <StatCard
              key="orders"
              label="Orders"
              value={counts.ordersToday ?? 0}
              format="count"
              href={`/dashboard/org/${organizerId}/orders`}
            />
          );
        }
        if ((hasBookingsCap || hasReservationsModule) && !hasFleetCap) {
          cards.push(
            <StatCard
              key="bookings"
              label="Bookings"
              value={counts.reservationsToday ?? counts.pendingReservations ?? 0}
              format="count"
              href={`/dashboard/org/${organizerId}/reservations`}
            />
          );
        }
        if (organizerTypes.hasFundraisers) {
          if (counts.raisedByCurrency?.length) {
            cards.push(...counts.raisedByCurrency.map((entry) => (
              <StatCard
                key={`raised-${entry.currency}`}
                label={tOverview("raisedCurrency", { currency: entry.currency })}
                value={entry.amount}
                format="money"
                currency={entry.currency}
                href={`/dashboard/org/${organizerId}/fundraisers`}
              />
            )));
          } else {
            cards.push(
              <StatCard
                key="raised-unknown"
                label="Total Raised"
                value={0}
                format="count"
                displayValue="—"
                href={`/dashboard/org/${organizerId}/fundraisers`}
              />
            );
          }
        }
        if (cards.length === 0) return null;
        return (
          <div className={`grid gap-3 sm:gap-4 ${cards.length <= 2 ? "grid-cols-2" : "grid-cols-2 xl:grid-cols-4"}`}>
            {cards.map((card, idx) => {
              const tone = idx === 0 ? "orange" : idx === cards.length - 1 && cards.length >= 3 ? "dark" : "neutral";
              return <React.Fragment key={card.key ?? idx}>{React.cloneElement(card, { tone })}</React.Fragment>;
            })}
          </div>
        );
      })()}

      {salesAnalyticsData && primaryBusiness && (
        <SalesAnalyticsSection
          businessName={primaryBusiness.name}
          days={salesAnalyticsData.days}
          salesByCurrency={salesAnalyticsData.salesByCurrency}
          ordersByHour={salesAnalyticsData.ordersByHour}
          orderCount={salesAnalyticsData.orderCount}
          timezone={siteTimezone}
        />
      )}

      {/* 4. Primary Action Area */}
      {visibleQuickActions.length > 0 && (
        <QuickActions
          actions={visibleQuickActions}
          organizerId={organizerId}
          additionalAction={(!workspaceHasContent && canCreateInvitations) ? <CreateInvitationButton label="+ New Invitation" className="px-4 py-2.5" /> : null}
        />
      )}

      {/* 5. Capability-Composed Sections (Bookings, Services, Orders/Menu, Products, Events, Fundraising, Reviews) */}
      <CapabilityOverviewSections
        organizerId={organizerId}
        capabilities={augmentedCaps as readonly import("@/lib/business-taxonomy").Capability[]}
        fromIso={periodRange.fromIso}
        toIso={periodRange.toIso}
        timezone={siteTimezone}
        canManage={canManage}
      />
      </div>
    </OverviewShell>
  );
}


