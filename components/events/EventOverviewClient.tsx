"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import {
  IconCalendar,
  IconCheck,
  IconChevronRight,
  IconCircle,
  IconExternalLink,
  IconMapPin,
  IconShare,
} from "@tabler/icons-react";
import { formatMoney } from "@/lib/money";
import type { AttentionItem } from "@/lib/overview-types";
import { NotificationBar } from "@/components/dashboard/overview/NotificationBar";
import { CountUpMetric } from "@/components/dashboard/overview/CountUpMetric";

export interface EventOverviewDayPoint {
  date: string;
  count: number;
  revenueByCurrency?: Record<string, number>;
}

export interface EventOverviewReplyItem {
  id: string;
  guestName: string;
  guestTitle: string | null;
  rsvpStatus: string;
  respondedAt: string | null;
}

export interface EventOverviewOrderItem {
  id: string;
  buyerName: string;
  quantity: number;
  totalAmount: number;
  currency: string;
  createdAt: string | null;
}

export interface EventChecklistItem {
  id: string;
  labelKey:
    | "checkDateVenue"
    | "checkInvitationPage"
    | "checkGuestsAdded"
    | "checkTicketTiers"
    | "checkTicketDesign"
    | "checkSeating"
    | "checkPublished";
  done: boolean;
  href: string;
}

export interface EventCurrencyTotal {
  currency: string;
  amount: number;
}

export interface EventOverviewProps {
  eventId: string;
  organizerId: string;
  title: string;
  slug: string | null;
  eventDate: string | null;
  venue: string | null;
  city: string | null;
  status: string;
  isInvitation: boolean;
  hasInvitationPage: boolean;
  attentionItems: AttentionItem[];
  daysToGo: number | null;
  dayState: "upcoming" | "today" | "past" | "none";
  // Invitation metrics
  invitedCount: number;
  acceptedCount: number;
  waitingCount: number;
  repliesSeries: EventOverviewDayPoint[];
  latestReplies: EventOverviewReplyItem[];
  // Ticketed metrics
  ticketsSold: number;
  revenueByCurrency: EventCurrencyTotal[];
  seatsLeft: number | null;
  salesSeries: EventOverviewDayPoint[];
  latestOrders: EventOverviewOrderItem[];
  checklist: EventChecklistItem[];
  periodDays?: number;
}

type TileTone = "orange" | "dark" | "neutral";

function MiniSpark({ values, tone }: { values: number[]; tone: TileTone }) {
  const id = useId().replace(/:/g, "");
  const reduceMotion = useReducedMotion();
  const pts = values.length >= 2 ? values : [0, ...values];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const range = max - min;
  const xy = pts.map((v, i) => {
    const x = 4 + (i * 76) / Math.max(pts.length - 1, 1);
    const y = range > 0 ? 34 - ((v - min) / range) * 26 : 32;
    return [x, y] as const;
  });
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const end = xy[xy.length - 1] ?? [80, 32];

  const strokeColor =
    tone === "orange"
      ? "#ffffff"
      : tone === "dark"
      ? "#fb923c"
      : "var(--primary)";
  const dotFill =
    tone === "orange"
      ? "var(--primary)"
      : tone === "dark"
      ? "#09090b"
      : "var(--card)";

  return (
    <svg viewBox="0 0 84 40" className="h-10 w-[84px] shrink-0 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}g`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={strokeColor} stopOpacity={tone === "orange" ? 0.35 : 0.25} />
          <stop offset="1" stopColor={strokeColor} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L80 38 L4 38 Z`} fill={`url(#${id}g)`} />
      <motion.path
        d={line}
        fill="none"
        stroke={strokeColor}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={reduceMotion ? false : { pathLength: 0, opacity: 0.4 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 0.75, ease: "easeOut" }}
      />
      <circle
        cx={end[0]}
        cy={end[1]}
        r="3"
        fill={dotFill}
        stroke={strokeColor}
        strokeWidth="2"
      />
    </svg>
  );
}

function MiniBars({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const pts = values.length > 0 ? values : [0, 0, 0, 0, 0, 0, 0];
  return (
    <div className="flex h-10 w-[84px] shrink-0 items-end gap-1" aria-hidden="true">
      {pts.map((v, i) => {
        const pct = v > 0 ? Math.max(18, Math.round((v / max) * 100)) : 10;
        const isLast = i === pts.length - 1;
        return (
          <div
            key={i}
            style={{ height: `${pct}%` }}
            className={`flex-1 rounded-full transition-all ${
              isLast
                ? "bg-primary"
                : v > 0
                ? "bg-zinc-300 dark:bg-zinc-600"
                : "bg-zinc-200 dark:bg-zinc-800"
            }`}
          />
        );
      })}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const t = useTranslations("Overview.eventOverview");
  const normalized = status.toLowerCase();
  const label =
    normalized === "published"
      ? t("statusPublished")
      : normalized === "archived"
      ? t("statusArchived")
      : t("statusDraft");

  const cls =
    normalized === "published"
      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25"
      : normalized === "archived"
      ? "bg-muted text-muted-foreground border-border"
      : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25";

  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cls}`}>
      {label}
    </span>
  );
}

export function EventOverviewClient({
  eventId,
  organizerId,
  title,
  slug,
  eventDate,
  venue,
  city,
  status,
  isInvitation,
  hasInvitationPage,
  attentionItems,
  daysToGo,
  dayState,
  invitedCount,
  acceptedCount,
  waitingCount,
  repliesSeries,
  latestReplies,
  ticketsSold,
  revenueByCurrency,
  seatsLeft,
  salesSeries,
  latestOrders,
  checklist,
  periodDays = 7,
}: EventOverviewProps) {
  const t = useTranslations("Overview.eventOverview");
  const locale = useLocale();
  const [copied, setCopied] = useState(false);

  const previewHref =
    isInvitation && hasInvitationPage
      ? `/invitation/builder-preview/${eventId}`
      : slug
      ? `/events/${slug}`
      : null;

  const handleShare = async () => {
    if (!slug) return;
    const url = `${window.location.origin}/events/${slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const formattedDate = eventDate
    ? new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(new Date(eventDate))
    : t("dateTba");

  const venueLabel = [venue, city].filter(Boolean).join(", ") || t("venueTba");

  const daysToGoDisplay =
    dayState === "none"
      ? t("noDate")
      : dayState === "today"
      ? t("today")
      : dayState === "past"
      ? t("past")
      : String(daysToGo ?? 0);

  const completedChecklist = checklist.filter((c) => c.done).length;
  const chartPoints = isInvitation ? repliesSeries : salesSeries;
  const maxChartCount = Math.max(...chartPoints.map((p) => p.count), 1);

  return (
    <div className="w-full space-y-5 pb-8">
      {/* Header: Name, date, venue, status, Preview or Share */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="truncate text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {title}
            </h1>
            <StatusBadge status={status} />
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <IconCalendar className="h-4 w-4 shrink-0" />
              <span>{formattedDate}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <IconMapPin className="h-4 w-4 shrink-0" />
              <span>{venueLabel}</span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {previewHref && (
            <Link
              href={previewHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground transition hover:bg-muted sm:text-sm"
            >
              <IconExternalLink className="h-4 w-4" />
              <span>{t("preview")}</span>
            </Link>
          )}
          {slug && (
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-95 sm:text-sm"
            >
              {copied ? <IconCheck className="h-4 w-4" /> : <IconShare className="h-4 w-4" />}
              <span>{copied ? t("copied") : t("share")}</span>
            </button>
          )}
        </div>
      </div>

      {/* Period switch for the charts below */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center rounded-full border border-border bg-card p-1 gap-1">
          {(
            [
              { days: 1, label: t("periodToday") },
              { days: 7, label: t("period7d") },
              { days: 30, label: t("period30d") },
              { days: 90, label: t("period90d") },
            ] as const
          ).map((opt) => (
            <Link
              key={opt.days}
              href={`?days=${opt.days}`}
              aria-current={periodDays === opt.days ? "true" : undefined}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors sm:text-sm ${
                periodDays === opt.days
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {opt.label}
            </Link>
          ))}
        </div>
        {periodDays >= 30 && (
          <p className="text-xs text-muted-foreground">{t("byWeekday")}</p>
        )}
      </div>

      {/* Needs attention */}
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
          storageKey={`event:${eventId}`}
        />
      )}

      {/* 4 KPI Tiles — matching restaurant Overview */}
      {isInvitation ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {/* Tile 1: Invited (orange primary) */}
          <Link
            href={`/dashboard/events/${eventId}/guests`}
            className="flex items-end justify-between gap-3 rounded-[22px] bg-primary p-5 text-primary-foreground transition hover:opacity-95"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary-foreground/80">
                {t("invited")}
              </p>
              <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
                <CountUpMetric value={invitedCount} format="count" />
              </p>
            </div>
            <MiniSpark values={repliesSeries.map((p) => p.count)} tone="orange" />
          </Link>

          {/* Tile 2: Accepted (dark contrast) */}
          <Link
            href={`/dashboard/events/${eventId}/guests`}
            className="flex items-end justify-between gap-3 rounded-[22px] bg-zinc-950 p-5 text-white transition hover:bg-zinc-900 dark:bg-zinc-900 dark:ring-1 dark:ring-border"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                {t("accepted")}
              </p>
              <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
                <CountUpMetric value={acceptedCount} format="count" />
              </p>
            </div>
            <MiniSpark values={repliesSeries.map((p) => p.count)} tone="dark" />
          </Link>

          {/* Tile 3: Waiting (neutral) */}
          <Link
            href={`/dashboard/events/${eventId}/guests`}
            className="flex items-end justify-between gap-3 rounded-[22px] border border-border bg-card p-5 text-card-foreground transition hover:border-primary/40"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("waiting")}
              </p>
              <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
                <CountUpMetric value={waitingCount} format="count" />
              </p>
            </div>
            <MiniBars values={repliesSeries.map((p) => p.count)} />
          </Link>

          {/* Tile 4: Days to go (neutral) */}
          <div className="flex items-end justify-between gap-3 rounded-[22px] border border-border bg-card p-5 text-card-foreground">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("daysToGo")}
              </p>
              <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
                {daysToGoDisplay}
              </p>
            </div>
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
              {formattedDate}
            </span>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {/* Tile 1: Tickets sold (orange primary) */}
          <Link
            href={`/dashboard/events/${eventId}/checkins`}
            className="flex items-end justify-between gap-3 rounded-[22px] bg-primary p-5 text-primary-foreground transition hover:opacity-95"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary-foreground/80">
                {t("ticketsSold")}
              </p>
              <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
                <CountUpMetric value={ticketsSold} format="count" />
              </p>
            </div>
            <MiniSpark values={salesSeries.map((p) => p.count)} tone="orange" />
          </Link>

          {/* Tile 2: Revenue (dark contrast, currencies separate) */}
          <div className="flex items-end justify-between gap-3 rounded-[22px] bg-zinc-950 p-5 text-white dark:bg-zinc-900 dark:ring-1 dark:ring-border">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                {t("revenue")}
              </p>
              {revenueByCurrency.length === 0 ? (
                <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">—</p>
              ) : (
                <div className="mt-2 space-y-0.5">
                  {revenueByCurrency.map((entry) => (
                    <p
                      key={entry.currency}
                      className="text-2xl font-bold tracking-tight tabular-nums sm:text-3xl"
                    >
                      {formatMoney(entry.amount, entry.currency)}
                    </p>
                  ))}
                </div>
              )}
            </div>
            <MiniSpark values={salesSeries.map((p) => p.count)} tone="dark" />
          </div>

          {/* Tile 3: Seats left (neutral) */}
          <Link
            href={`/dashboard/events/${eventId}/seating`}
            className="flex items-end justify-between gap-3 rounded-[22px] border border-border bg-card p-5 text-card-foreground transition hover:border-primary/40"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("seatsLeft")}
              </p>
              <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
                {seatsLeft === null ? "—" : <CountUpMetric value={seatsLeft} format="count" />}
              </p>
            </div>
            <MiniBars values={salesSeries.map((p) => p.count)} />
          </Link>

          {/* Tile 4: Days to go (neutral) */}
          <div className="flex items-end justify-between gap-3 rounded-[22px] border border-border bg-card p-5 text-card-foreground">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("daysToGo")}
              </p>
              <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
                {daysToGoDisplay}
              </p>
            </div>
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
              {formattedDate}
            </span>
          </div>
        </div>
      )}

      {/* Main grid: Chart over time + Latest replies/orders */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Chart */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                {isInvitation ? t("repliesOverTime") : t("ticketSalesOverTime")}
              </h2>
              <p className="text-xs text-muted-foreground">
                {isInvitation ? t("repliesOverTimeSub") : t("ticketSalesOverTimeSub")}
              </p>
            </div>
          </div>

          <div className="mt-6 flex h-44 items-end gap-2 sm:gap-3">
            {chartPoints.map((pt) => {
              const pct = pt.count > 0 ? Math.max(10, Math.round((pt.count / maxChartCount) * 100)) : 4;
              const shortDay = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(
                new Date(pt.date + "T12:00:00Z")
              );
              return (
                <div key={pt.date} className="flex flex-1 flex-col items-center gap-2">
                  <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
                    {pt.count > 0 ? pt.count : ""}
                  </span>
                  <div className="flex h-32 w-full items-end">
                    <div
                      style={{ height: `${pct}%` }}
                      className={`w-full rounded-t-xl transition-all ${
                        pt.count > 0 ? "bg-primary" : "bg-muted"
                      }`}
                    />
                  </div>
                  <span className="text-[11px] font-medium text-muted-foreground">{shortDay}</span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right: Latest replies or ticket orders */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="text-base font-semibold text-foreground">
              {isInvitation ? t("latestReplies") : t("latestOrders")}
            </h2>
            <Link
              href={
                isInvitation
                  ? `/dashboard/events/${eventId}/guests`
                  : `/dashboard/events/${eventId}/checkins`
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              <span>{t("viewAll")}</span>
              <IconChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {isInvitation ? (
            latestReplies.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t("latestRepliesEmpty")}
              </p>
            ) : (
              <div className="divide-y divide-border">
                {latestReplies.map((reply) => {
                  const statusLabel =
                    reply.rsvpStatus === "accepted"
                      ? t("rsvpAccepted")
                      : reply.rsvpStatus === "declined"
                      ? t("rsvpDeclined")
                      : t("rsvpMaybe");
                  const statusCls =
                    reply.rsvpStatus === "accepted"
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : reply.rsvpStatus === "declined"
                      ? "bg-red-500/15 text-red-700 dark:text-red-300"
                      : "bg-amber-500/15 text-amber-700 dark:text-amber-300";
                  return (
                    <div key={reply.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {reply.guestName}
                        </p>
                        {reply.guestTitle && (
                          <p className="truncate text-xs text-muted-foreground">
                            {reply.guestTitle}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusCls}`}>
                          {statusLabel}
                        </span>
                        {reply.respondedAt && (
                          <span className="text-[11px] text-muted-foreground">
                            {new Intl.DateTimeFormat(locale, {
                              month: "short",
                              day: "numeric",
                            }).format(new Date(reply.respondedAt))}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : latestOrders.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("latestOrdersEmpty")}
            </p>
          ) : (
            <div className="divide-y divide-border">
              {latestOrders.map((order) => (
                <div key={order.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {order.buyerName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t("ticketsCount", { count: order.quantity })}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-semibold tabular-nums text-foreground">
                      {formatMoney(order.totalAmount, order.currency)}
                    </p>
                    {order.createdAt && (
                      <p className="text-[11px] text-muted-foreground">
                        {new Intl.DateTimeFormat(locale, {
                          month: "short",
                          day: "numeric",
                        }).format(new Date(order.createdAt))}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Setup checklist */}
      <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground">{t("setupChecklist")}</h2>
            <p className="text-xs text-muted-foreground">
              {t("setupChecklistSub", { done: completedChecklist, total: checklist.length })}
            </p>
          </div>
          <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold tabular-nums text-foreground">
            {checklist.length > 0 ? Math.round((completedChecklist / checklist.length) * 100) : 0}%
          </span>
        </div>

        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all duration-500"
            style={{
              width: `${checklist.length > 0 ? Math.round((completedChecklist / checklist.length) * 100) : 0}%`,
            }}
          />
        </div>

        <div className="mt-4 divide-y divide-border">
          {checklist.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-90"
            >
              <div className="flex items-center gap-3">
                {item.done ? (
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <IconCheck className="h-3.5 w-3.5" />
                  </span>
                ) : (
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground">
                    <IconCircle className="h-4 w-4" />
                  </span>
                )}
                <span
                  className={`text-sm font-medium ${
                    item.done ? "text-muted-foreground line-through" : "text-foreground"
                  }`}
                >
                  {t(item.labelKey)}
                </span>
              </div>
              <IconChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
