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

interface TicketTypeRow {
  id: string;
  name: string | null;
  quantity: number | null;
  currency: string | null;
}

interface TicketOrderRow {
  id: string;
  ticket_id: string | null;
  quantity: number | null;
  total_amount: number | string | null;
  currency: string | null;
  status: string | null;
  created_at: string;
}

interface InvitationRow {
  id: string;
  invitation_status: string | null;
  rsvp_status: string | null;
  rsvp_at: string | null;
  created_at: string;
}

interface CheckinRow {
  id: string;
  checked_in_at: string | null;
  created_at: string | null;
}

const PAID_TICKET_STATUSES = new Set(["valid", "used", "completed", "paid"]);

export interface EventAnalyticsData {
  eventId: string;
  eventTitle: string;
  isInvitation: boolean;
  periodDays: AnalyticsPeriodDays;
  timezone: string;
  currentStartDateKey: string;
  currentEndDateKey: string;
  hasTickets: boolean;
  ticketsSoldInPeriod: number;
  previousTicketsSold: number;
  totalTicketsSoldAllTime: number;
  revenueByCurrency: CurrencyComparison[];
  ticketTypeBreakdown: RankedMetricItem[];
  checkinsInPeriod: number;
  previousCheckins: number;
  totalCheckinsAllTime: number;
  dailySeries: DailyMetricPoint[];
  rsvps?: {
    invitedTotal: number;
    acceptedTotal: number;
    declinedTotal: number;
    pendingTotal: number;
    acceptedInPeriod: number;
    previousAccepted: number;
  };
}

export async function loadEventAnalyticsData(
  admin: SupabaseClient,
  params: {
    eventId: string;
    eventTitle: string;
    isInvitation: boolean;
    periodDays: AnalyticsPeriodDays;
    timezone: string;
    locale: string;
  }
): Promise<EventAnalyticsData> {
  const { eventId, eventTitle, isInvitation, periodDays, timezone, locale } = params;
  const windows = resolveAnalyticsWindows(periodDays, timezone);

  const [ticketTypesRes, ticketOrders, checkins, invitations] = await Promise.all([
    admin
      .from("tickets")
      .select("id, name, quantity, currency")
      .eq("event_id", eventId),
    fetchAllRows<TicketOrderRow>((from, to) =>
      admin
        .from("ticket_orders")
        .select("id, ticket_id, quantity, total_amount, currency, status, created_at")
        .eq("event_id", eventId)
        .order("created_at", { ascending: true })
        .range(from, to)
    ),
    fetchAllRows<CheckinRow>((from, to) =>
      admin
        .from("checkins")
        .select("id, checked_in_at, created_at")
        .eq("event_id", eventId)
        .order("created_at", { ascending: true })
        .range(from, to)
    ),
    isInvitation
      ? fetchAllRows<InvitationRow>((from, to) =>
          admin
            .from("event_invitations")
            .select("id, invitation_status, rsvp_status, rsvp_at, created_at")
            .eq("event_id", eventId)
            .order("created_at", { ascending: true })
            .range(from, to)
        )
      : Promise.resolve([] as InvitationRow[]),
  ]);

  const ticketTypes = (ticketTypesRes.data ?? []) as TicketTypeRow[];
  const ticketNameById = new Map(
    ticketTypes.map((t) => [t.id, (t.name || "Ticket").trim() || "Ticket"])
  );
  const defaultCurrency =
    ticketTypes.find((t) => t.currency)?.currency?.trim().toUpperCase() || "USD";

  const dailySeries = createEmptyDailySeries(windows.currentDateKeys, locale);
  const dailyByKey = new Map(dailySeries.map((d) => [d.dateKey, d]));

  const currentFromMs = windows.currentFrom.getTime();
  const currentToMs = windows.currentTo.getTime();
  const previousFromMs = windows.previousFrom.getTime();

  // ── Ticket orders ────────────────────────────────────────────────────────
  let ticketsSoldInPeriod = 0;
  let previousTicketsSold = 0;
  let totalTicketsSoldAllTime = 0;
  const currentRevenue: Record<string, number> = {};
  const previousRevenue: Record<string, number> = {};
  const byTicketType = new Map<
    string,
    { id: string; name: string; count: number; amountsByCurrency: Record<string, number> }
  >();

  for (const row of ticketOrders) {
    const status = (row.status || "").toLowerCase();
    if (!PAID_TICKET_STATUSES.has(status)) continue;

    const qty = Math.max(1, Number(row.quantity ?? 1));
    const amount = Number(row.total_amount ?? 0);
    const currency = (row.currency || defaultCurrency).trim().toUpperCase() || "USD";
    totalTicketsSoldAllTime += qty;

    const createdMs = Date.parse(row.created_at);
    if (!Number.isFinite(createdMs)) continue;

    if (createdMs >= currentFromMs && createdMs <= currentToMs) {
      ticketsSoldInPeriod += qty;
      if (Number.isFinite(amount)) {
        addCurrencyAmount(currentRevenue, currency, amount);
      }

      if (!isInvitation) {
        const dateKey = getDateKeyInTimezone(row.created_at, windows.timezone);
        const dayBucket = dailyByKey.get(dateKey);
        if (dayBucket) {
          dayBucket.count += qty;
          if (Number.isFinite(amount)) {
            addCurrencyAmount(dayBucket.amountsByCurrency, currency, amount);
          }
        }
      }

      const typeKey = row.ticket_id || "general";
      const typeName =
        (row.ticket_id && ticketNameById.get(row.ticket_id)) || "Ticket";
      const existing = byTicketType.get(typeKey) ?? {
        id: typeKey,
        name: typeName,
        count: 0,
        amountsByCurrency: {},
      };
      existing.count += qty;
      if (Number.isFinite(amount)) {
        addCurrencyAmount(existing.amountsByCurrency, currency, amount);
      }
      byTicketType.set(typeKey, existing);
    } else if (createdMs >= previousFromMs && createdMs < currentFromMs) {
      previousTicketsSold += qty;
      if (Number.isFinite(amount)) {
        addCurrencyAmount(previousRevenue, currency, amount);
      }
    }
  }

  // ── Check-ins ────────────────────────────────────────────────────────────
  let checkinsInPeriod = 0;
  let previousCheckins = 0;
  const totalCheckinsAllTime = checkins.length;

  for (const c of checkins) {
    const ts = c.checked_in_at || c.created_at;
    if (!ts) continue;
    const ms = Date.parse(ts);
    if (!Number.isFinite(ms)) continue;
    if (ms >= currentFromMs && ms <= currentToMs) {
      checkinsInPeriod += 1;
    } else if (ms >= previousFromMs && ms < currentFromMs) {
      previousCheckins += 1;
    }
  }

  // ── RSVPs (invitation events) ────────────────────────────────────────────
  let rsvps: EventAnalyticsData["rsvps"] = undefined;
  if (isInvitation) {
    const active = invitations.filter(
      (i) => i.invitation_status !== "cancelled" && i.invitation_status !== "revoked"
    );
    let acceptedTotal = 0;
    let declinedTotal = 0;
    let pendingTotal = 0;
    let acceptedInPeriod = 0;
    let previousAccepted = 0;

    for (const inv of active) {
      const rsvp = (inv.rsvp_status || "pending").toLowerCase();
      if (rsvp === "accepted") acceptedTotal += 1;
      else if (rsvp === "declined") declinedTotal += 1;
      else pendingTotal += 1;

      if (rsvp !== "pending" && inv.rsvp_at) {
        const ms = Date.parse(inv.rsvp_at);
        if (Number.isFinite(ms)) {
          if (ms >= currentFromMs && ms <= currentToMs) {
            if (rsvp === "accepted") acceptedInPeriod += 1;
            const dateKey = getDateKeyInTimezone(inv.rsvp_at, windows.timezone);
            const dayBucket = dailyByKey.get(dateKey);
            if (dayBucket) dayBucket.count += 1;
          } else if (ms >= previousFromMs && ms < currentFromMs && rsvp === "accepted") {
            previousAccepted += 1;
          }
        }
      }
    }

    rsvps = {
      invitedTotal: active.length,
      acceptedTotal,
      declinedTotal,
      pendingTotal,
      acceptedInPeriod,
      previousAccepted,
    };
  }

  return {
    eventId,
    eventTitle,
    isInvitation,
    periodDays,
    timezone: windows.timezone,
    currentStartDateKey: windows.currentStartDateKey,
    currentEndDateKey: windows.currentEndDateKey,
    hasTickets: ticketTypes.length > 0 || totalTicketsSoldAllTime > 0,
    ticketsSoldInPeriod,
    previousTicketsSold,
    totalTicketsSoldAllTime,
    revenueByCurrency: mergeCurrencyComparisons(currentRevenue, previousRevenue),
    ticketTypeBreakdown: Array.from(byTicketType.values()).sort((a, b) => b.count - a.count),
    checkinsInPeriod,
    previousCheckins,
    totalCheckinsAllTime,
    dailySeries,
    rsvps,
  };
}
