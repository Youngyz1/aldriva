import { notFound } from "next/navigation";
import { assertCanManageEvent } from "@/lib/entity-authz";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { getTranslations } from "next-intl/server";
import { isInvitationEvent } from "@/lib/invitation-events";
import type { AttentionItem } from "@/lib/overview-types";
import {
  EventOverviewClient,
  type EventChecklistItem,
  type EventCurrencyTotal,
  type EventOverviewDayPoint,
  type EventOverviewOrderItem,
  type EventOverviewReplyItem,
} from "@/components/events/EventOverviewClient";

function getLast7DaysIso(): string[] {
  const days: string[] = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

export default async function EventOverviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const t = await getTranslations("Overview.eventOverview");
  const auth = await assertCanManageEvent(id);
  if (!auth.ok) return notFound();

  const admin = createSupabaseAdmin();
  const { data: event } = await admin
    .from("events")
    .select("id, title, slug, event_date, venue, city, status, organizer_id, kind, visibility, ticket_template")
    .eq("id", id)
    .maybeSingle();
  if (!event) return notFound();

  const isInvitation = isInvitationEvent(event as { kind?: string | null });

  const [
    { data: invitationPage },
    { count: seatsTotalCount },
    { count: seatsAvailableCount },
  ] = await Promise.all([
    admin.from("event_invitation_pages").select("event_id").eq("event_id", id).maybeSingle(),
    admin.from("seats").select("id", { count: "exact", head: true }).eq("event_id", id),
    admin
      .from("seats")
      .select("id", { count: "exact", head: true })
      .eq("event_id", id)
      .eq("status", "available")
      .is("assigned_invitation_id", null),
  ]);

  const hasInvitationPage = Boolean(invitationPage);
  const days = getLast7DaysIso();

  // Days to go calculation
  let daysToGo: number | null = null;
  let dayState: "upcoming" | "today" | "past" | "none" = "none";
  if (event.event_date) {
    const now = new Date();
    const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const ev = new Date(event.event_date);
    const evUtc = Date.UTC(ev.getUTCFullYear(), ev.getUTCMonth(), ev.getUTCDate());
    const diffDays = Math.round((evUtc - todayUtc) / (1000 * 60 * 60 * 24));
    if (diffDays > 0) {
      dayState = "upcoming";
      daysToGo = diffDays;
    } else if (diffDays === 0) {
      dayState = "today";
      daysToGo = 0;
    } else {
      dayState = "past";
      daysToGo = diffDays;
    }
  }

  let invitedCount = 0;
  let acceptedCount = 0;
  let waitingCount = 0;
  let repliesSeries: EventOverviewDayPoint[] = days.map((date) => ({ date, count: 0 }));
  let latestReplies: EventOverviewReplyItem[] = [];

  let ticketsSold = 0;
  let revenueByCurrency: EventCurrencyTotal[] = [];
  let seatsLeft: number | null = null;
  let salesSeries: EventOverviewDayPoint[] = days.map((date) => ({ date, count: 0 }));
  let latestOrders: EventOverviewOrderItem[] = [];
  let hasTickets = false;

  if (isInvitation) {
    const { data: invitations } = await admin
      .from("event_invitations")
      .select("id, guest_name, guest_title, invitation_status, rsvp_status, rsvp_at, created_at")
      .eq("event_id", id);

    const active = (invitations ?? []).filter(
      (i) => i.invitation_status !== "cancelled" && i.invitation_status !== "revoked"
    );
    invitedCount = active.length;
    acceptedCount = active.filter((i) => i.rsvp_status === "accepted").length;
    waitingCount = active.filter((i) => !i.rsvp_status || i.rsvp_status === "pending").length;

    const replyByDay = new Map<string, number>();
    for (const d of days) replyByDay.set(d, 0);
    for (const inv of active) {
      if (inv.rsvp_status && inv.rsvp_status !== "pending" && inv.rsvp_at) {
        const dayKey = new Date(inv.rsvp_at).toISOString().slice(0, 10);
        if (replyByDay.has(dayKey)) {
          replyByDay.set(dayKey, (replyByDay.get(dayKey) ?? 0) + 1);
        }
      }
    }
    repliesSeries = days.map((date) => ({ date, count: replyByDay.get(date) ?? 0 }));

    latestReplies = active
      .filter((i) => i.rsvp_status && i.rsvp_status !== "pending")
      .sort((a, b) => {
        const ta = a.rsvp_at ? new Date(a.rsvp_at).getTime() : 0;
        const tb = b.rsvp_at ? new Date(b.rsvp_at).getTime() : 0;
        return tb - ta;
      })
      .slice(0, 6)
      .map((i) => ({
        id: i.id,
        guestName: i.guest_name || "Guest",
        guestTitle: i.guest_title ?? null,
        rsvpStatus: i.rsvp_status ?? "pending",
        respondedAt: i.rsvp_at ?? null,
      }));
  } else {
    const [{ data: ticketTypes }, { data: ticketOrders }] = await Promise.all([
      admin.from("tickets").select("id, quantity, currency").eq("event_id", id),
      admin
        .from("ticket_orders")
        .select("id, buyer_name, buyer_email, quantity, total_amount, currency, status, created_at")
        .eq("event_id", id)
        .order("created_at", { ascending: false }),
    ]);

    const ticketsList = ticketTypes ?? [];
    hasTickets = ticketsList.length > 0;
    const defaultCurrency = ticketsList.find((tk) => tk.currency)?.currency || "USD";

    const paidOrders = (ticketOrders ?? []).filter(
      (o) =>
        o.status === "valid" ||
        o.status === "used" ||
        o.status === "completed" ||
        o.status === "paid"
    );

    ticketsSold = paidOrders.reduce((sum, o) => sum + (o.quantity || 1), 0);

    // Keep currencies strictly separate
    const currencyMap = new Map<string, number>();
    for (const o of paidOrders) {
      const cur = (o.currency || defaultCurrency || "USD").toUpperCase();
      currencyMap.set(cur, (currencyMap.get(cur) ?? 0) + (Number(o.total_amount) || 0));
    }
    revenueByCurrency = Array.from(currencyMap.entries()).map(([currency, amount]) => ({
      currency,
      amount,
    }));

    const totalTicketCapacity = ticketsList.reduce((sum, tk) => sum + (tk.quantity || 0), 0);
    if (totalTicketCapacity > 0) {
      seatsLeft = Math.max(totalTicketCapacity - ticketsSold, 0);
    } else if ((seatsTotalCount ?? 0) > 0) {
      seatsLeft = seatsAvailableCount ?? 0;
    } else {
      seatsLeft = null;
    }

    const salesByDay = new Map<string, number>();
    for (const d of days) salesByDay.set(d, 0);
    for (const o of paidOrders) {
      if (o.created_at) {
        const dayKey = new Date(o.created_at).toISOString().slice(0, 10);
        if (salesByDay.has(dayKey)) {
          salesByDay.set(dayKey, (salesByDay.get(dayKey) ?? 0) + (o.quantity || 1));
        }
      }
    }
    salesSeries = days.map((date) => ({ date, count: salesByDay.get(date) ?? 0 }));

    latestOrders = paidOrders.slice(0, 6).map((o) => ({
      id: o.id,
      buyerName: o.buyer_name || o.buyer_email || "Attendee",
      quantity: o.quantity || 1,
      totalAmount: Number(o.total_amount) || 0,
      currency: (o.currency || defaultCurrency || "USD").toUpperCase(),
      createdAt: o.created_at ?? null,
    }));
  }

  // Needs attention
  const attentionItems: AttentionItem[] = [];
  if (!event.event_date) {
    attentionItems.push({
      id: "missing-date",
      kind: "setup_incomplete",
      priority: "medium",
      title: t("attentionMissingDate"),
      description: t("attentionMissingDateDesc"),
      actionLabel: t("editDetails"),
      href: `/events/edit/${id}`,
    });
  }
  if (!event.venue && !event.city) {
    attentionItems.push({
      id: "missing-venue",
      kind: "setup_incomplete",
      priority: "medium",
      title: t("attentionMissingVenue"),
      description: t("attentionMissingVenueDesc"),
      actionLabel: t("editDetails"),
      href: `/events/edit/${id}`,
    });
  }
  if (event.status === "draft") {
    attentionItems.push({
      id: "draft-status",
      kind: "unpublished_changes",
      priority: "medium",
      title: t("attentionDraft"),
      description: t("attentionDraftDesc"),
      actionLabel: t("editDetails"),
      href: `/events/edit/${id}`,
    });
  }
  if (isInvitation && waitingCount > 0) {
    attentionItems.push({
      id: "replies-waiting",
      kind: "pending_reservations",
      priority: "medium",
      count: waitingCount,
      title: t("attentionRepliesWaiting", { count: waitingCount }),
      description: t("attentionRepliesWaitingDesc"),
      actionLabel: t("reviewGuests"),
      href: `/dashboard/events/${id}/guests`,
    });
  }

  // Setup checklist
  const checklist: EventChecklistItem[] = isInvitation
    ? [
        {
          id: "date-venue",
          labelKey: "checkDateVenue",
          done: Boolean(event.event_date && (event.venue || event.city)),
          href: `/events/edit/${id}`,
        },
        {
          id: "invitation-page",
          labelKey: "checkInvitationPage",
          done: hasInvitationPage,
          href: `/dashboard/events/${id}/invitation-page`,
        },
        {
          id: "guests",
          labelKey: "checkGuestsAdded",
          done: invitedCount > 0,
          href: `/dashboard/events/${id}/guests`,
        },
        {
          id: "seating",
          labelKey: "checkSeating",
          done: (seatsTotalCount ?? 0) > 0,
          href: `/dashboard/events/${id}/seating`,
        },
        {
          id: "published",
          labelKey: "checkPublished",
          done: event.status === "published",
          href: `/events/edit/${id}`,
        },
      ]
    : [
        {
          id: "date-venue",
          labelKey: "checkDateVenue",
          done: Boolean(event.event_date && (event.venue || event.city)),
          href: `/events/edit/${id}`,
        },
        {
          id: "tickets",
          labelKey: "checkTicketTiers",
          done: hasTickets,
          href: `/events/edit/${id}`,
        },
        {
          id: "ticket-design",
          labelKey: "checkTicketDesign",
          done: Boolean(event.ticket_template),
          href: `/dashboard/events/${id}/ticket-design`,
        },
        {
          id: "seating",
          labelKey: "checkSeating",
          done: (seatsTotalCount ?? 0) > 0,
          href: `/dashboard/events/${id}/seating`,
        },
        {
          id: "published",
          labelKey: "checkPublished",
          done: event.status === "published",
          href: `/events/edit/${id}`,
        },
      ];

  return (
    <EventOverviewClient
      eventId={id}
      organizerId={event.organizer_id ?? ""}
      title={event.title}
      slug={event.slug ?? null}
      eventDate={event.event_date ?? null}
      venue={event.venue ?? null}
      city={event.city ?? null}
      status={event.status ?? "draft"}
      isInvitation={isInvitation}
      hasInvitationPage={hasInvitationPage}
      attentionItems={attentionItems}
      daysToGo={daysToGo}
      dayState={dayState}
      invitedCount={invitedCount}
      acceptedCount={acceptedCount}
      waitingCount={waitingCount}
      repliesSeries={repliesSeries}
      latestReplies={latestReplies}
      ticketsSold={ticketsSold}
      revenueByCurrency={revenueByCurrency}
      seatsLeft={seatsLeft}
      salesSeries={salesSeries}
      latestOrders={latestOrders}
      checklist={checklist}
    />
  );
}
