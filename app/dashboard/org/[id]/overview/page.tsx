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
import { getStartOfTodayInTimezone, getEndOfTodayInTimezone, isTodayInTimezone, resolveDeviceOrSavedTimezone, DEVICE_TIMEZONE_COOKIE } from "@/lib/date-timezone";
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
import { NotificationBar } from "@/components/dashboard/overview/NotificationBar";
import { SetupBanner } from "@/components/dashboard/overview/SetupBanner";
import { StatCard } from "@/components/dashboard/overview/StatCard";
import { SalesAnalyticsSection } from "@/components/dashboard/overview/SalesAnalyticsSection";
import { Overview } from "@/components/dashboard/overview/Overview";
import { RentalOverview, type RentalCurrencyAmount, type RentalCurrencyMetric, type RentalDailySeries, type RentalQueueItem } from "@/components/dashboard/overview/RentalOverview";
import { ServiceOverview, type ServiceBusiestHour, type ServiceUpcomingAppointment } from "@/components/dashboard/overview/ServiceOverview";
import { QuickActions } from "@/components/dashboard/overview/QuickActions";
import { CapabilityOverviewSections } from "@/components/dashboard/overview/CapabilityOverviewSections";
import { formatPeriodRangeLabel, parsePeriodSearchParams, resolvePeriodRange, type PeriodRange } from "@/lib/dashboard/date-range";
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
      .select("id, name, slug, user_id, follower_offset, events_offset, average_rating, review_count")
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

  // 2. Resolve the timezone: the business's own saved zone first
  // (businesses.timezone, then website metadata), else the viewer's device
  // zone, else UTC. Never a fixed city.
  let savedTimezone: unknown = null;
  if (primaryBusiness?.id) {
    const { data: tzRow } = await supabase
      .from("businesses")
      .select("timezone")
      .eq("id", primaryBusiness.id)
      .maybeSingle();
    savedTimezone = (tzRow as { timezone?: string | null } | null)?.timezone ?? null;
  }
  const siteMetaForTz =
    primaryWebsite?.metadata && typeof primaryWebsite.metadata === "object"
      ? (primaryWebsite.metadata as Record<string, unknown>)
      : {};
  const siteTimezone = resolveDeviceOrSavedTimezone(
    [savedTimezone, siteMetaForTz.timezone],
    cookieStore.get(DEVICE_TIMEZONE_COOKIE)?.value
  );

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
    const queryStart = new Date(periodRange.from.getTime() - 2 * 86_400_000).toISOString();
    let startRow = 0;

    try {
      while (true) {
        const { data, error } = await supabase
          .from("orders")
          .select("created_at, total_amount, currency, status, payment_status")
          .eq("organizer_id", organizerId)
          .eq("business_id", primaryBusiness.id)
          .gte("created_at", queryStart)
          .lte("created_at", periodRange.toIso)
          .neq("status", "cancelled")
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(startRow, startRow + pageSize - 1);

        if (error) throw error;
        const rows = (data ?? []) as SalesAnalyticsOrderRow[];
        salesAnalyticsRows.push(...rows);
        if (rows.length < pageSize || salesAnalyticsRows.length >= 20000) break;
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
  // Sales charts follow the selected period: Today and 7d are daily,
  // 30d/90d/month (and long custom ranges) add up by weekday (Mon..Sun).
  const salesPeriodKind = periodValue.kind;
  const salesRangeDayCount =
    Math.round((periodRange.to.getTime() - periodRange.from.getTime()) / 86_400_000) + 1;
  const salesBucketByWeekday =
    salesPeriodKind === "30d" ||
    salesPeriodKind === "90d" ||
    salesPeriodKind === "month" ||
    (salesPeriodKind === "custom" && salesRangeDayCount > 14);
  const salesChartDailyKeys = (() => {
    const count = Math.min(Math.max(salesRangeDayCount, 1), 366);
    if (salesPeriodKind === "custom") {
      const startParts = getDateParts(periodRange.from, siteTimezone);
      return Array.from({ length: count }, (_, index) => {
        const d = new Date(Date.UTC(startParts.year, startParts.month - 1, startParts.day + index));
        return d.toISOString().slice(0, 10);
      });
    }
    return getRecentLocalDateKeys(now, siteTimezone, count);
  })();
  const salesChartWeekdayKeys = (() => {
    const todayParts = getDateParts(now, siteTimezone);
    const todayUtcMs = Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day);
    const sinceMonday = (new Date(todayUtcMs).getUTCDay() + 6) % 7;
    return Array.from({ length: 7 }, (_, index) =>
      new Date(todayUtcMs - sinceMonday * 86_400_000 + index * 86_400_000).toISOString().slice(0, 10)
    );
  })();
  const salesChartDays = salesBucketByWeekday ? salesChartWeekdayKeys : salesChartDailyKeys;
  let salesAnalyticsData: {
    days: string[];
    salesByCurrency: Array<{ currency: string; values: number[] }>;
    ordersByHour: number[][];
    orderCount: number;
    bucketByWeekday: boolean;
    periodKind: string;
  } | null = null;

  if (salesAnalyticsRows) {
    const dailyIndex = new Map(salesChartDailyKeys.map((date, index) => [date, index]));
    const columnCount = salesChartDays.length;
    const columnOf = (localDate: string): number | undefined => {
      if (!dailyIndex.has(localDate)) return undefined;
      if (!salesBucketByWeekday) return dailyIndex.get(localDate);
      const dow = new Date(`${localDate}T12:00:00Z`).getUTCDay();
      return (dow + 6) % 7;
    };
    const dateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: siteTimezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    const hourlyOrders = Array.from({ length: 24 }, () => Array(columnCount).fill(0) as number[]);
    const salesByCurrency = new Map<string, number[]>();
    let orderCount = 0;

    for (const order of salesAnalyticsRows) {
      const createdAt = new Date(order.created_at);
      if (!Number.isFinite(createdAt.getTime())) continue;
      const parts = Object.fromEntries(
        dateTimeFormatter.formatToParts(createdAt).map((part) => [part.type, part.value])
      );
      const localDate = `${parts.year}-${parts.month}-${parts.day}`;
      const index = columnOf(localDate);
      if (index === undefined) continue;

      const hour = Number(parts.hour) % 24;
      hourlyOrders[hour][index] += 1;
      orderCount += 1;

      if (order.payment_status === "refunded") continue;
      const currency = String(order.currency || "USD").trim().toUpperCase();
      const values = salesByCurrency.get(currency) ?? (Array(columnCount).fill(0) as number[]);
      values[index] += Number(order.total_amount || 0);
      salesByCurrency.set(currency, values);
    }

    salesAnalyticsData = {
      days: salesChartDays,
      salesByCurrency: Array.from(salesByCurrency, ([currency, values]) => ({ currency, values }))
        .sort((a, b) => a.currency.localeCompare(b.currency)),
      ordersByHour: hourlyOrders,
      orderCount,
      bucketByWeekday: salesBucketByWeekday,
      periodKind: salesPeriodKind,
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
        <div className="pb-6">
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
            days={salesAnalyticsData?.days ?? salesChartDays}
            salesByCurrency={salesAnalyticsData?.salesByCurrency ?? []}
            ordersByHour={salesAnalyticsData?.ordersByHour ?? Array.from({ length: 24 }, () => Array(salesChartDays.length).fill(0) as number[])}
            orderCount={salesAnalyticsData?.orderCount ?? 0}
            analyticsAvailable={salesAnalyticsData !== null}
            bucketByWeekday={salesAnalyticsData?.bucketByWeekday ?? salesBucketByWeekday}
            periodKind={salesAnalyticsData?.periodKind ?? salesPeriodKind}
            recentOrders={recentOrders}
          />
        </div>
      </OverviewShell>
    );
  }

  if (hasFleetCapability && primaryBusiness) {
    const endOfToday = getEndOfTodayInTimezone(siteTimezone, now);
    const yesterdayAnchor = new Date(now.getTime() - 86_400_000);
    const startOfYesterday = getStartOfTodayInTimezone(siteTimezone, yesterdayAnchor);
    const endOfYesterday = getEndOfTodayInTimezone(siteTimezone, yesterdayAnchor);
    const last7dRange = resolvePeriodRange("7d", siteTimezone, undefined, undefined, now);
    const thisMonthRange = resolvePeriodRange("month", siteTimezone, undefined, undefined, now);
    const periodRangeLabel = formatPeriodRangeLabel(periodRange.from, periodRange.to, siteTimezone);

    let fleetSize = 0;
    let availableNow = 0;
    let outOnRental = 0;
    let maintenanceCount = 0;
    let pendingCount = 0;
    let pickupsTodayCount = 0;
    let returnsTodayCount = 0;
    let overdueCount = 0;
    let todayPickups: RentalQueueItem[] = [];
    let todayReturns: RentalQueueItem[] = [];
    let revenueMetrics: RentalCurrencyMetric[] = [];
    let revenueToday: RentalCurrencyAmount[] = [];
    let revenueYesterday: RentalCurrencyAmount[] = [];
    let revenue7d: RentalCurrencyAmount[] = [];
    let revenueThisMonth: RentalCurrencyAmount[] = [];
    let outstandingBalances: RentalCurrencyAmount[] = [];
    let methodBreakdown: Array<{ method: string; currency: string; amount: number }> = [];
    let bookingsCreatedInPeriod = 0;
    let pickupsInPeriod = 0;
    let returnsInPeriod = 0;
    const outOnRentalSeries = Array(7).fill(0) as number[];
    let revenue7dByCurrency: RentalDailySeries[] = [];

    try {
      const revenueWindowStart = new Date(
        Math.min(
          previousPeriodRange.from.getTime(),
          periodRange.from.getTime(),
          startOfYesterday.getTime(),
          last7dRange.from.getTime(),
          thisMonthRange.from.getTime()
        )
      ).toISOString();
      const revenueWindowEnd = new Date(
        Math.max(periodRange.to.getTime(), endOfToday.getTime())
      ).toISOString();

      const [
        vehicleRes,
        bookingRes,
        periodPaymentsRes,
        bookingsCreatedRes,
        pickupsInPeriodRes,
        returnsInPeriodRes,
      ] = await Promise.all([
        supabase
          .from("vehicles")
          .select("id, status")
          .eq("organizer_id", organizerId)
          .eq("business_id", primaryBusiness.id)
          .eq("is_active", true),
        supabase
          .from("rental_bookings")
          .select("id, booking_number, customer_name, starts_at, ends_at, status, is_overdue, rental_amount, snapshot_currency, vehicles ( make, model, license_plate )")
          .eq("organizer_id", organizerId)
          .eq("business_id", primaryBusiness.id)
          .in("status", ["pending", "awaiting_payment", "confirmed", "active"]),
        supabase
          .from("rental_payments")
          .select("booking_id, amount, currency, kind, method, direction, created_at")
          .eq("organizer_id", organizerId)
          .eq("applied", true)
          .gte("created_at", revenueWindowStart)
          .lte("created_at", revenueWindowEnd),
        supabase
          .from("rental_bookings")
          .select("id", { count: "exact", head: true })
          .eq("organizer_id", organizerId)
          .gte("created_at", periodRange.fromIso)
          .lte("created_at", periodRange.toIso),
        supabase
          .from("rental_bookings")
          .select("id", { count: "exact", head: true })
          .eq("organizer_id", organizerId)
          .gte("starts_at", periodRange.fromIso)
          .lte("starts_at", periodRange.toIso),
        supabase
          .from("rental_bookings")
          .select("id", { count: "exact", head: true })
          .eq("organizer_id", organizerId)
          .gte("ends_at", periodRange.fromIso)
          .lte("ends_at", periodRange.toIso),
      ]);

      if (!vehicleRes.error && vehicleRes.data) {
        fleetSize = vehicleRes.data.length;
        availableNow = vehicleRes.data.filter((v) => v.status === "available").length;
        outOnRental = vehicleRes.data.filter((v) => v.status === "rented").length;
        maintenanceCount = vehicleRes.data.filter((v) => v.status === "maintenance").length;
      }

      type RentalPaymentRow = {
        booking_id: string;
        amount: number | string | null;
        currency: string | null;
        kind: string;
        method: string;
        direction: string;
        created_at: string;
      };

      let activeBookings: Array<{ id: string; rental_amount: number; currency: string }> = [];
      if (!bookingRes.error && bookingRes.data) {
        const bookings = bookingRes.data;
        pendingCount = bookings.filter((b) => b.status === "pending").length;
        overdueCount = bookings.filter((b) => b.is_overdue && b.status === "active").length;
        activeBookings = bookings.map((b) => ({
          id: b.id,
          rental_amount: Number(b.rental_amount) || 0,
          currency: String(b.snapshot_currency || "USD").trim().toUpperCase(),
        }));

        for (const b of bookings) {
          const ts = new Date(b.starts_at).getTime();
          if (Number.isFinite(ts) && ts >= periodRange.from.getTime() && ts <= periodRange.to.getTime()) {
            const bucket = getPeriodBucketIndex(ts, periodRange.from, periodRange.to, 7);
            outOnRentalSeries[bucket] += 1;
          }
        }

        const mapRow = (b: typeof bookings[0]): RentalQueueItem => {
          const v = Array.isArray(b.vehicles) ? b.vehicles[0] : (b.vehicles as Record<string, string> | null);
          return {
            id: b.id,
            bookingNumber: b.booking_number,
            customerName: b.customer_name,
            startsAt: b.starts_at,
            endsAt: b.ends_at,
            status: b.status,
            isOverdue: Boolean(b.is_overdue),
            vehicleMake: v?.make ?? null,
            vehicleModel: v?.model ?? null,
            vehiclePlate: v?.license_plate ?? null,
          };
        };

        const allPickups = bookings.filter((b) => {
          const s = new Date(b.starts_at).getTime();
          return s >= startOfToday.getTime() && s <= endOfToday.getTime() && b.status === "confirmed";
        });
        pickupsTodayCount = allPickups.length;
        todayPickups = allPickups.map(mapRow).slice(0, 5);

        const allReturns = bookings.filter((b) => {
          const e = new Date(b.ends_at).getTime();
          return e >= startOfToday.getTime() && e <= endOfToday.getTime() && b.status === "active";
        });
        returnsTodayCount = allReturns.length;
        todayReturns = allReturns.map(mapRow).slice(0, 5);
      }

      const periodPaymentRows = (!periodPaymentsRes.error && periodPaymentsRes.data)
        ? (periodPaymentsRes.data as RentalPaymentRow[])
        : [];

      const sumByCurrency = (from: Date, to: Date) => {
        const fromMs = from.getTime();
        const toMs = to.getTime();
        const totals = new Map<string, number>();
        for (const row of periodPaymentRows) {
          const createdMs = new Date(row.created_at).getTime();
          if (createdMs < fromMs || createdMs > toMs) continue;
          const amount = Number(row.amount) || 0;
          const currency = String(row.currency || "USD").trim().toUpperCase();
          let signed = 0;
          if (row.direction === "credit" && (row.kind === "rental_charge" || row.kind === "advance" || row.kind === "balance")) {
            signed = amount;
          } else if (row.direction === "debit" && row.kind === "refund") {
            signed = -amount;
          }
          if (signed !== 0) totals.set(currency, (totals.get(currency) ?? 0) + signed);
        }
        return totals;
      };

      const revenueThisPeriodMap = sumByCurrency(periodRange.from, periodRange.to);
      const revenuePreviousPeriodMap = sumByCurrency(previousPeriodRange.from, previousPeriodRange.to);
      const revenueTodayMap = sumByCurrency(startOfToday, endOfToday);
      const revenueYesterdayMap = sumByCurrency(startOfYesterday, endOfYesterday);
      const revenue7dMap = sumByCurrency(last7dRange.from, last7dRange.to);
      const revenueThisMonthMap = sumByCurrency(thisMonthRange.from, thisMonthRange.to);

      const periodBucketsByCurrency = new Map<string, number[]>();
      const dailyBucketsByCurrency = new Map<string, number[]>();
      const dayIndex = new Map(salesAnalyticsDays.map((date, index) => [date, index]));
      const dateFormatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: siteTimezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      const methodTotals = new Map<string, number>();

      for (const row of periodPaymentRows) {
        const createdMs = new Date(row.created_at).getTime();
        if (!Number.isFinite(createdMs)) continue;
        const amount = Number(row.amount) || 0;
        let signed = 0;
        if (row.direction === "credit" && (row.kind === "rental_charge" || row.kind === "advance" || row.kind === "balance")) {
          signed = amount;
        } else if (row.direction === "debit" && row.kind === "refund") {
          signed = -amount;
        } else {
          continue;
        }
        const currency = String(row.currency || "USD").trim().toUpperCase();

        if (createdMs >= periodRange.from.getTime() && createdMs <= periodRange.to.getTime()) {
          const bucket = getPeriodBucketIndex(createdMs, periodRange.from, periodRange.to, 7);
          const arr = periodBucketsByCurrency.get(currency) ?? (Array(7).fill(0) as number[]);
          arr[bucket] += signed;
          periodBucketsByCurrency.set(currency, arr);

          const mKey = `${currency}:${row.method}`;
          methodTotals.set(mKey, (methodTotals.get(mKey) ?? 0) + signed);
        }

        const parts = Object.fromEntries(dateFormatter.formatToParts(new Date(createdMs)).map((p) => [p.type, p.value]));
        const localDate = `${parts.year}-${parts.month}-${parts.day}`;
        const dIdx = dayIndex.get(localDate);
        if (dIdx !== undefined) {
          const arr = dailyBucketsByCurrency.get(currency) ?? (Array(7).fill(0) as number[]);
          arr[dIdx] += signed;
          dailyBucketsByCurrency.set(currency, arr);
        }
      }

      methodBreakdown = Array.from(methodTotals.entries())
        .map(([key, amount]) => {
          const [currency, method] = key.split(":");
          return { method, currency, amount };
        })
        .filter((entry) => entry.amount !== 0)
        .sort((a, b) => b.amount - a.amount);

      bookingsCreatedInPeriod = bookingsCreatedRes.count ?? 0;
      pickupsInPeriod = pickupsInPeriodRes.count ?? 0;
      returnsInPeriod = returnsInPeriodRes.count ?? 0;

      if (activeBookings.length > 0) {
        const { data: allPaymentsForActive } = await supabase
          .from("rental_payments")
          .select("booking_id, amount, currency, kind, direction, applied")
          .eq("organizer_id", organizerId)
          .eq("applied", true)
          .in("booking_id", activeBookings.map((b) => b.id));

        const netPaidByBookingCurrency = new Map<string, number>();
        for (const row of (allPaymentsForActive ?? []) as Array<{ booking_id: string; amount: number | string | null; currency: string | null; kind: string; direction: string }>) {
          const amount = Number(row.amount) || 0;
          let signed = 0;
          if (row.direction === "credit" && (row.kind === "rental_charge" || row.kind === "advance" || row.kind === "balance")) {
            signed = amount;
          } else if (row.direction === "debit" && row.kind === "refund") {
            signed = -amount;
          } else {
            continue;
          }
          const currency = String(row.currency || "USD").trim().toUpperCase();
          const key = `${row.booking_id}:${currency}`;
          netPaidByBookingCurrency.set(key, (netPaidByBookingCurrency.get(key) ?? 0) + signed);
        }

        const outstandingTotals = new Map<string, number>();
        for (const booking of activeBookings) {
          const key = `${booking.id}:${booking.currency}`;
          const netPaid = netPaidByBookingCurrency.get(key) ?? 0;
          outstandingTotals.set(
            booking.currency,
            (outstandingTotals.get(booking.currency) ?? 0) + Math.max(0, booking.rental_amount - netPaid)
          );
        }
        outstandingBalances = Array.from(outstandingTotals, ([currency, amount]) => ({ currency, amount }))
          .sort((a, b) => a.currency.localeCompare(b.currency));
      }

      const currencies = new Set<string>([
        ...periodPaymentRows.map((row) => String(row.currency || "USD").trim().toUpperCase()),
        ...activeBookings.map((booking) => booking.currency),
      ]);
      if (currencies.size === 0) currencies.add("USD");
      const sortedCurrencies = Array.from(currencies).sort((a, b) => a.localeCompare(b));
      const toList = (m: Map<string, number>): RentalCurrencyAmount[] =>
        sortedCurrencies.map((currency) => ({ currency, amount: m.get(currency) ?? 0 }));

      revenueMetrics = sortedCurrencies.map((currency) => ({
        currency,
        current: revenueThisPeriodMap.get(currency) ?? 0,
        previous: revenuePreviousPeriodMap.get(currency) ?? 0,
        series: periodBucketsByCurrency.get(currency) ?? (Array(7).fill(0) as number[]),
      }));
      revenueToday = toList(revenueTodayMap);
      revenueYesterday = toList(revenueYesterdayMap);
      revenue7d = toList(revenue7dMap);
      revenueThisMonth = toList(revenueThisMonthMap);
      revenue7dByCurrency = sortedCurrencies.map((currency) => ({
        currency,
        values: dailyBucketsByCurrency.get(currency) ?? (Array(7).fill(0) as number[]),
      }));
      if (outstandingBalances.length === 0) {
        outstandingBalances = toList(new Map());
      }
    } catch (rentalOverviewErr) {
      console.error("[OrgOverviewPage] Non-fatal rental overview fetch failure:", rentalOverviewErr);
    }

    const rentalAttentionItems: AttentionItem[] = [];
    if (overdueCount > 0) {
      rentalAttentionItems.push({
        id: "rental_overdue_returns",
        kind: "overdue_orders",
        title: `${overdueCount} overdue return${overdueCount === 1 ? "" : "s"}`,
        description: "Active rentals past their scheduled return time.",
        count: overdueCount,
        href: `/dashboard/org/${organizerId}/rentals?status=active`,
        actionLabel: "Review returns",
        priority: "high",
      });
    }
    if (pendingCount > 0) {
      rentalAttentionItems.push({
        id: "rental_pending_approvals",
        kind: "pending_reservations",
        title: `${pendingCount} pending rental approval${pendingCount === 1 ? "" : "s"}`,
        description: "Booking requests waiting for confirmation.",
        count: pendingCount,
        href: `/dashboard/org/${organizerId}/rentals?status=pending`,
        actionLabel: "Review bookings",
        priority: "high",
      });
    }
    rentalAttentionItems.push(
      ...attentionItems.filter((item) => !["pending_orders", "overdue_orders", "pending_reservations"].includes(item.kind))
    );

    const utilization = fleetSize > 0 ? Math.round((outOnRental / fleetSize) * 100) : 0;
    const hasReviewsFeature = (capabilities as readonly string[]).includes("REVIEWS");

    return (
      <OverviewShell
        workspaceName={org.name}
        wide
        header={
          <EntityHeader
            name={primaryBusiness.name}
            pageTitle={tOverview("title")}
            statusBadge={foodStatusLabel}
            statusTone={foodStatusTone}
            currentPeriod={periodRange.kind}
            timezone={siteTimezone}
            from={periodValue.from}
            to={periodValue.to}
            refreshLabel={tOverview("foodOverview.refreshOverview")}
            primaryAction={canManage ? {
              href: fleetSize === 0
                ? `/dashboard/org/${organizerId}/fleet/new`
                : `/dashboard/org/${organizerId}/rentals`,
              label: fleetSize === 0 ? "Add Vehicle" : "All Bookings",
            } : undefined}
          />
        }
      >
        <div className="pb-6">
          <RentalOverview
            organizerId={organizerId}
            businessName={primaryBusiness.name}
            timezone={siteTimezone}
            periodRangeLabel={periodRangeLabel}
            attentionItems={rentalAttentionItems}
            checklistSteps={checklistSteps}
            canManage={canManage}
            hasReviewsFeature={hasReviewsFeature}
            websiteSlug={primaryWebsite?.slug ?? null}
            websitePublished={primaryWebsite?.status === "published"}
            revenueMetrics={revenueMetrics}
            fleetSize={fleetSize}
            availableNow={availableNow}
            outOnRental={outOnRental}
            maintenanceCount={maintenanceCount}
            pendingCount={pendingCount}
            pickupsTodayCount={pickupsTodayCount}
            returnsTodayCount={returnsTodayCount}
            utilization={utilization}
            outstandingBalances={outstandingBalances}
            outOnRentalSeries={outOnRentalSeries}
            days={salesAnalyticsDays}
            revenue7dByCurrency={revenue7dByCurrency}
            revenueToday={revenueToday}
            revenueYesterday={revenueYesterday}
            revenue7d={revenue7d}
            revenueThisMonth={revenueThisMonth}
            methodBreakdown={methodBreakdown}
            bookingsCreatedInPeriod={bookingsCreatedInPeriod}
            pickupsInPeriod={pickupsInPeriod}
            returnsInPeriod={returnsInPeriod}
            todayPickups={todayPickups}
            todayReturns={todayReturns}
          />
        </div>
      </OverviewShell>
    );
  }

  const hasServiceCapability = (capabilities as readonly string[]).some((c) =>
    ["SERVICES", "BOOKINGS", "APPOINTMENTS"].includes(c)
  );
  let hasAppointmentBookings = false;
  if (primaryBusiness && !hasFleetCapability) {
    try {
      const { count: apptCount } = await supabase
        .from("reservations")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", organizerId)
        .eq("booking_type", "appointment")
        .limit(1);
      hasAppointmentBookings = (apptCount ?? 0) > 0;
    } catch {}
  }

  if (primaryBusiness && (hasServiceCapability || serviceCountTotal > 0 || hasAppointmentBookings)) {
    let todaysAppointments = 0;
    let waitingConfirmation = 0;
    let completedCount = 0;
    let noShowCount = 0;
    let unpricedServicesCount = 0;
    const dayIndex = new Map(salesAnalyticsDays.map((d, i) => [d, i]));
    const bookingsByDay = Array(7).fill(0) as number[];
    const hourCounts = new Map<number, number>();
    let upcomingAppointments: ServiceUpcomingAppointment[] = [];

    const dateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: siteTimezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });

    try {
      const [{ data: apptRows }, { count: unpricedCount }, { count: productsCount }, posAccessRes] =
        await Promise.all([
          supabase
            .from("reservations")
            .select("id, customer_name, starts_at, status, booking_details")
            .eq("organizer_id", organizerId)
            .eq("booking_type", "appointment")
            .order("starts_at", { ascending: true })
            .limit(500),
          supabase
            .from("services")
            .select("id", { count: "exact", head: true })
            .eq("organizer_id", organizerId)
            .is("price", null),
          org.user_id
            ? supabase
                .from("products")
                .select("id", { count: "exact", head: true })
                .eq("owner_id", org.user_id)
            : Promise.resolve({ count: 0 }),
          import("@/lib/staff/pos-access-server")
            .then((m) => m.getPosAccess(primaryBusiness.id))
            .catch(() => ({ canView: false })),
        ]);

      unpricedServicesCount = unpricedCount ?? 0;
      const nowMs = now.getTime();
      const upcomingList: ServiceUpcomingAppointment[] = [];

      for (const row of apptRows ?? []) {
        const status = String((row as { status?: string | null }).status ?? "");
        const startsAt = String((row as { starts_at?: string | null }).starts_at ?? "");
        if (status === "pending") waitingConfirmation += 1;
        if (status === "completed") completedCount += 1;
        if (status === "no_show") noShowCount += 1;

        if (startsAt) {
          if (status !== "cancelled" && status !== "declined" && isTodayInTimezone(startsAt, siteTimezone, now)) {
            todaysAppointments += 1;
          }
          const dt = new Date(startsAt);
          if (Number.isFinite(dt.getTime())) {
            const parts = Object.fromEntries(
              dateTimeFormatter.formatToParts(dt).map((p) => [p.type, p.value])
            );
            const localDate = `${parts.year}-${parts.month}-${parts.day}`;
            const idx = dayIndex.get(localDate);
            if (idx !== undefined && status !== "cancelled" && status !== "declined") {
              bookingsByDay[idx] += 1;
            }
            const hr = Number(parts.hour) % 24;
            if (status !== "cancelled" && status !== "declined") {
              hourCounts.set(hr, (hourCounts.get(hr) ?? 0) + 1);
            }
            if ((status === "pending" || status === "confirmed") && dt.getTime() >= nowMs && upcomingList.length < 6) {
              const details = (row as { booking_details?: unknown }).booking_details as
                | { service_title?: unknown; service_type?: unknown }
                | null
                | undefined;
              upcomingList.push({
                id: String((row as { id: string }).id),
                customerName: String((row as { customer_name?: string | null }).customer_name ?? "Guest"),
                serviceTitle:
                  (typeof details?.service_title === "string" && details.service_title) ||
                  (typeof details?.service_type === "string" && details.service_type) ||
                  null,
                startsAt,
                status,
              });
            }
          }
        }
      }

      upcomingAppointments = upcomingList;

      const busiestHours: ServiceBusiestHour[] = Array.from(hourCounts.entries())
        .map(([hour, count]) => ({ hour, count }))
        .sort((a, b) => b.count - a.count || a.hour - b.hour)
        .slice(0, 6);

      const serviceAttentionItems: AttentionItem[] = [];
      if (waitingConfirmation > 0) {
        serviceAttentionItems.push({
          id: "pending-bookings",
          kind: "pending_reservations",
          priority: "high",
          count: waitingConfirmation,
          title: tOverview("serviceOverview.attentionPendingBookings", { count: waitingConfirmation }),
          description: tOverview("serviceOverview.attentionPendingBookingsDesc"),
          actionLabel: tOverview("serviceOverview.reviewBookings"),
          href: `/dashboard/org/${organizerId}/bookings`,
        });
      }
      if (unpricedServicesCount > 0) {
        serviceAttentionItems.push({
          id: "unpriced-services",
          kind: "setup_incomplete",
          priority: "medium",
          count: unpricedServicesCount,
          title: tOverview("serviceOverview.attentionUnpricedServices", { count: unpricedServicesCount }),
          description: tOverview("serviceOverview.attentionUnpricedServicesDesc"),
          actionLabel: tOverview("serviceOverview.reviewServices"),
          href: `/dashboard/org/${organizerId}/services`,
        });
      }
      serviceAttentionItems.push(
        ...attentionItems.filter(
          (item) => !["pending_orders", "overdue_orders", "pending_reservations"].includes(item.kind)
        )
      );

      const hasShopOrPos = (productsCount ?? 0) > 0 || Boolean(posAccessRes?.canView);
      const showSalesSection =
        hasShopOrPos && Boolean((foodSalesMetrics?.length ?? 0) > 0 || (foodOrderMetrics?.current ?? 0) > 0);
      const hasReviewsFeature = (capabilities as readonly string[]).includes("REVIEWS");

      return (
        <OverviewShell
          workspaceName={org.name}
          wide
          header={
            <EntityHeader
              name={primaryBusiness.name}
              pageTitle={tOverview("title")}
              statusBadge={foodStatusLabel}
              statusTone={foodStatusTone}
              currentPeriod={periodRange.kind}
              timezone={siteTimezone}
              from={periodValue.from}
              to={periodValue.to}
              refreshLabel={tOverview("serviceOverview.refreshOverview")}
              primaryAction={
                canManage
                  ? {
                      href: `/dashboard/org/${organizerId}/services/new`,
                      label: tOverview("serviceOverview.newService"),
                    }
                  : undefined
              }
            />
          }
        >
          <div className="pb-6">
            <ServiceOverview
              organizerId={organizerId}
              timezone={siteTimezone}
              attentionItems={serviceAttentionItems}
              todaysAppointments={todaysAppointments}
              waitingConfirmation={waitingConfirmation}
              completedCount={completedCount}
              noShowCount={noShowCount}
              days={salesAnalyticsDays}
              bookingsByDay={bookingsByDay}
              busiestHours={busiestHours}
              upcomingAppointments={upcomingAppointments}
              canManage={canManage}
              canEditWebsite={canManage}
              websiteSlug={primaryWebsite?.slug ?? null}
              websitePublished={primaryWebsite?.status === "published"}
              hasReviewsFeature={hasReviewsFeature}
              showSalesSection={showSalesSection}
              salesByCurrency={(foodSalesMetrics ?? []).map((m) => ({
                currency: m.currency,
                current: m.current,
              }))}
              salesOrderCount={foodOrderMetrics?.current ?? 0}
            />
          </div>
        </OverviewShell>
      );
    } catch (serviceOverviewErr) {
      console.error("[OrgOverviewPage] Non-fatal service overview fetch failure:", serviceOverviewErr);
    }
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
      <div className="space-y-6 pb-6">
      {/* 1. Needs Attention */}
      {attentionItems.length > 0 && (
        <NotificationBar
          items={attentionItems.map((item) => ({
            id: item.id,
            title: item.title,
            description: item.description,
            href: item.href,
            iconKind: item.kind,
          }))}
          organizerId={organizerId}
          storageKey={`org:${organizerId}:${primaryBusiness?.id ?? "all"}`}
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
        const cardsGridClass =
          cards.length === 1
            ? "grid-cols-1"
            : cards.length === 2
              ? "grid-cols-2"
              : cards.length === 3
                ? "grid-cols-2 xl:grid-cols-3"
                : "grid-cols-2 xl:grid-cols-4";
        return (
          <div className={`grid gap-3 sm:gap-4 ${cardsGridClass}`}>
            {cards.map((card, idx) => {
              const tone = idx === 0 ? "orange" : idx === cards.length - 1 && cards.length >= 3 ? "dark" : "neutral";
              const spanClass = cards.length === 3 && idx === 2 ? "col-span-2 xl:col-span-1" : undefined;
              return (
                <div key={card.key ?? idx} className={spanClass}>
                  {React.cloneElement(card, { tone })}
                </div>
              );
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
          bucketByWeekday={salesAnalyticsData.bucketByWeekday}
          periodKind={salesAnalyticsData.periodKind}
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


