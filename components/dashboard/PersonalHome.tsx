"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  IconAlertTriangle,
  IconArrowRight,
  IconArticle,
  IconBuildingStore,
  IconCalendar,
  IconChevronDown,
  IconChevronRight,
  IconHeart,
  IconPackage,
  IconPlus,
} from "@tabler/icons-react";
import type { AccountDashboardData } from "@/lib/dashboard/account-blocks-registry";
import { formatMoney } from "@/lib/money";
import { CountUpMetric } from "@/components/dashboard/overview/CountUpMetric";
import {
  OverviewTile,
  OVERVIEW_TILE_COUNT_CLASS,
  overviewTileMutedClass,
} from "@/components/dashboard/overview/OverviewTile";

export interface PersonalHomeOrganizerRow {
  id: string;
  name: string;
  typeLabel: string;
  status: string;
  href: string;
  stats?: Array<{ label: string; value: string }>;
}

export interface PersonalHomeCurrencyTotal {
  currency: string;
  total: number;
}

export interface PersonalHomeProps {
  displayName: string;
  accountData: AccountDashboardData;
  organizers: PersonalHomeOrganizerRow[];
  hasOrganizers: boolean;
  pendingRequestsTotal: number;
  eventCount: number;
  draftCount: number;
  ticketCount: number;
  donationCount: number;
  donationsByCurrency: PersonalHomeCurrencyTotal[];
}

export function PersonalHome({
  displayName,
  accountData,
  organizers,
  hasOrganizers,
  pendingRequestsTotal,
  eventCount,
  draftCount,
  ticketCount,
  donationCount,
  donationsByCurrency,
}: PersonalHomeProps) {
  const t = useTranslations("PersonalHome");
  const locale = useLocale();
  const [createOpen, setCreateOpen] = useState(false);
  const [showAllAttention, setShowAllAttention] = useState(false);
  const createRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!createOpen) return;
    function onDocClick(e: MouseEvent) {
      if (createRef.current && !createRef.current.contains(e.target as Node)) {
        setCreateOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [createOpen]);

  const createOptions = [
    { label: t("createBusiness"), href: "/dashboard/businesses/new", icon: IconBuildingStore },
    { label: t("createEvent"), href: "/dashboard/events/new", icon: IconCalendar },
    { label: t("createFundraiser"), href: "/dashboard/fundraisers/new", icon: IconHeart },
    { label: t("createArticle"), href: "/dashboard/articles/new", icon: IconArticle },
    { label: t("createProduct"), href: "/dashboard/products/new", icon: IconPackage },
  ];

  const attentionItems = accountData.attentionItems;
  const visibleAttention = showAllAttention ? attentionItems : attentionItems.slice(0, 5);

  const pendingHref =
    organizers.find((o) => o.status === "pending")?.href ??
    organizers[0]?.href ??
    "/dashboard/organizations";

  // Combine Events & Fundraisers chronologically for the left column
  const eventsAndCampaigns = [
    ...accountData.events.map((ev) => ({
      id: `event-${ev.id}`,
      kind: "event" as const,
      title: ev.title,
      status: ev.status,
      date: ev.event_date || ev.created_at,
      href: ev.href,
    })),
    ...accountData.fundraisers.map((f) => ({
      id: `fundraiser-${f.id}`,
      kind: "fundraiser" as const,
      title: f.title,
      status: f.status,
      date: f.created_at,
      href: f.href,
    })),
  ]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 6);

  const recentSupporting = accountData.supporting.slice(0, 6);

  return (
    <div className="w-full space-y-5 pb-8">
      {/* 1. Welcome back, [user's real name] + ONE Create button */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {t("welcomeBack", { name: displayName })}
        </h1>

        <div ref={createRef} className="relative">
          <button
            type="button"
            onClick={() => setCreateOpen((v) => !v)}
            aria-expanded={createOpen}
            aria-haspopup="menu"
            className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-95 sm:text-sm"
          >
            <IconPlus className="h-4 w-4" />
            <span>{t("create")}</span>
            <IconChevronDown className={`h-4 w-4 transition-transform ${createOpen ? "rotate-180" : ""}`} />
          </button>

          {createOpen && (
            <div
              role="menu"
              className="absolute right-0 z-50 mt-2 w-52 overflow-hidden rounded-[22px] border border-border bg-card py-1.5 shadow-lg"
            >
              {createOptions.map((opt) => {
                const Icon = opt.icon;
                return (
                  <Link
                    key={opt.href}
                    href={opt.href}
                    role="menuitem"
                    onClick={() => setCreateOpen(false)}
                    className="flex items-center gap-3 px-4 py-2.5 text-sm font-medium text-foreground transition hover:bg-muted"
                  >
                    <Icon className="h-4 w-4 text-muted-foreground" />
                    <span>{opt.label}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </header>

      {/* 2. Needs attention: slim one-line rows, 5 at most, then "Show all". Hide if empty. */}
      {attentionItems.length > 0 && (
        <section className="rounded-[22px] border border-border bg-card p-4 sm:p-5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <IconAlertTriangle className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-semibold text-foreground">{t("needsAttention")}</h2>
            </div>
            {attentionItems.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllAttention((v) => !v)}
                className="text-xs font-semibold text-primary hover:underline"
              >
                {showAllAttention
                  ? t("showLess")
                  : t("showAll", { count: attentionItems.length })}
              </button>
            )}
          </div>

          <ul className="divide-y divide-border">
            {visibleAttention.map((item) => (
              <li key={item.id}>
                <Link
                  href={item.href}
                  className="group flex items-center justify-between gap-3 py-2.5 text-sm transition hover:opacity-85"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="truncate font-medium text-foreground">{item.title}</span>
                    {item.detail && (
                      <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                        · {item.detail}
                      </span>
                    )}
                  </div>
                  <IconChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 3. Four tiles using shared OverviewTile */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {hasOrganizers ? (
          <OverviewTile
            label={t("pendingRequests")}
            tone="orange"
            index={0}
            href={pendingHref}
          >
            <div className="mt-3">
              <p className={OVERVIEW_TILE_COUNT_CLASS}>
                <CountUpMetric value={pendingRequestsTotal} format="count" className="tabular-nums" />
              </p>
            </div>
          </OverviewTile>
        ) : (
          <OverviewTile
            label={t("myEvents")}
            tone="orange"
            index={0}
            href="/dashboard/events"
          >
            <div className="mt-3">
              <p className={OVERVIEW_TILE_COUNT_CLASS}>
                <CountUpMetric value={eventCount} format="count" className="tabular-nums" />
              </p>
            </div>
          </OverviewTile>
        )}

        {hasOrganizers ? (
          <OverviewTile
            label={t("myEvents")}
            tone="neutral"
            index={1}
            href="/dashboard/events"
          >
            <div className="mt-3">
              <p className={OVERVIEW_TILE_COUNT_CLASS}>
                <CountUpMetric value={eventCount} format="count" className="tabular-nums" />
              </p>
            </div>
          </OverviewTile>
        ) : (
          <OverviewTile
            label={t("drafts")}
            tone="neutral"
            index={1}
            href="/dashboard/events?status=draft"
          >
            <div className="mt-3">
              <p className={OVERVIEW_TILE_COUNT_CLASS}>
                <CountUpMetric value={draftCount} format="count" className="tabular-nums" />
              </p>
            </div>
          </OverviewTile>
        )}

        <OverviewTile
          label={t("myTickets")}
          tone="neutral"
          index={2}
          href="/my-tickets"
        >
          <div className="mt-3">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>
              <CountUpMetric value={ticketCount} format="count" className="tabular-nums" />
            </p>
          </div>
        </OverviewTile>

        <OverviewTile
          label={t("myDonations")}
          tone="dark"
          index={3}
          href="/dashboard/donations"
        >
          <div className="mt-3 space-y-1">
            <p className={OVERVIEW_TILE_COUNT_CLASS}>
              <CountUpMetric value={donationCount} format="count" className="tabular-nums" />
            </p>
            {donationsByCurrency.length > 0 && (
              <p className={`truncate text-xs tabular-nums ${overviewTileMutedClass("dark")}`}>
                {donationsByCurrency
                  .map((c) => formatMoney(c.total, c.currency, locale === "fr" ? "fr-FR" : "en-US"))
                  .join(" · ")}
              </p>
            )}
          </div>
        </OverviewTile>
      </div>

      {/* 4. My organizers (hide if none; larger card if 1; compact clickable rows if several, 5 max then All organizers) */}
      {organizers.length === 1 && (
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("myOrganizers")}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-bold text-foreground">
                  {organizers[0].name}
                </h2>
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                  {organizers[0].typeLabel}
                </span>
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  {organizers[0].status}
                </span>
              </div>
            </div>
            <Link
              href={organizers[0].href}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-95 sm:text-sm"
            >
              <span>{t("openDashboard")}</span>
              <IconArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {organizers[0].stats && organizers[0].stats.length > 0 && (
            <dl className="mt-4 grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-3">
              {organizers[0].stats.slice(0, 3).map((st) => (
                <div key={st.label}>
                  <dt className="text-xs text-muted-foreground">{st.label}</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                    {st.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      {organizers.length > 1 && (
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="text-base font-semibold text-foreground">{t("myOrganizers")}</h2>
            {organizers.length > 5 && (
              <Link
                href="/dashboard/organizations"
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
              >
                <span>{t("allOrganizers", { count: organizers.length })}</span>
                <IconChevronRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>

          <ul className="divide-y divide-border">
            {organizers.slice(0, 5).map((org) => (
              <li key={org.id}>
                <Link
                  href={org.href}
                  className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-85"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="truncate text-sm font-medium text-foreground">{org.name}</span>
                    <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                      {org.typeLabel}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="text-xs font-medium text-muted-foreground">{org.status}</span>
                    <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 5. My events & campaigns beside recent tickets & donations */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="text-base font-semibold text-foreground">{t("eventsAndCampaigns")}</h2>
            <div className="flex items-center gap-3 text-xs font-semibold text-primary">
              <Link href="/dashboard/events" className="hover:underline">
                {t("viewEvents")}
              </Link>
              <Link href="/dashboard/fundraisers" className="hover:underline">
                {t("viewCampaigns")}
              </Link>
            </div>
          </div>

          {eventsAndCampaigns.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("noEventsOrCampaigns")}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {eventsAndCampaigns.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-85"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {item.kind === "event" ? t("eventBadge") : t("campaignBadge")} ·{" "}
                        {new Intl.DateTimeFormat(locale, {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        }).format(new Date(item.date))}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                        {item.status}
                      </span>
                      <IconChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="text-base font-semibold text-foreground">
              {t("recentTicketsAndDonations")}
            </h2>
            <div className="flex items-center gap-3 text-xs font-semibold text-primary">
              <Link href="/my-tickets" className="hover:underline">
                {t("viewTickets")}
              </Link>
              <Link href="/dashboard/donations" className="hover:underline">
                {t("viewDonations")}
              </Link>
            </div>
          </div>

          {recentSupporting.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("noTicketsOrDonations")}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {recentSupporting.map((item) => (
                <li key={`${item.type}-${item.id}`}>
                  <Link
                    href={item.href}
                    className="group flex items-center justify-between gap-3 py-3 transition hover:opacity-85"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{item.detail}</p>
                    </div>
                    <IconChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
