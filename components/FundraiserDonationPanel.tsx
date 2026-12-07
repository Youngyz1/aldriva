"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { IconX as X } from "@tabler/icons-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ShareFundraiserButton } from "@/app/fundraisers/[slug]/FundraiserActions";
import FundraiserProgressRing from "@/components/fundraisers/FundraiserProgressRing";
import { LatestDonorTicker } from "@/components/fundraisers/FundraiserDonationTicker";
import {
  DONATIONS_PAGE_SIZE,
  getDonationModalHref,
  getDonationModalState,
  isAnonymousDonorName,
  type DonationModalTab,
} from "@/lib/fundraiser-donations";
import { formatMoney } from "@/lib/money";
import { formatCompactMoney } from "@/lib/compact-money";
import { parseDbTimestamp } from "@/lib/db-timestamp.mjs";

type DonorProfile = {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
} | null;

export type FundraiserDonation = {
  id: string;
  donor_name: string | null;
  amount: number | string | null;
  currency: string | null;
  created_at: string;
  profile?: DonorProfile;
};

export type FundraiserDonationCopy = {
  raised: string;
  goalLine: string;
  recentDonations: string;
  topCurrencyNote: string;
  anonymous: string;
  noDonations: string;
  noTopDonations: string;
  seeAll: string;
  seeTop: string;
  modalTitle: string;
  all: string;
  top: string;
  close: string;
  listDescription: string;
  donateNow: string;
  share: string;
  shareAriaLabel: string;
  linkCopied: string;
  linkCopyFailed: string;
  topDonation: string;
  justNow: string;
  loading: string;
  loadError: string;
  retry: string;
};

function formatAmount(value: string | number | null, currency: string | null, locale: string) {
  const amount = Number(value ?? 0);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currency || "USD",
      maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    }).format(amount);
  } catch {
    return formatMoney(amount, "USD");
  }
}

function timeAgo(value: string, locale: string, justNow: string) {
  const date = parseDbTimestamp(value);
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return justNow;

  const relative = new Intl.RelativeTimeFormat(locale, {
    numeric: "auto",
    style: "short",
  });
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), "minute");
  if (seconds < 86_400) return relative.format(-Math.floor(seconds / 3600), "hour");
  if (seconds < 7 * 86_400) return relative.format(-Math.floor(seconds / 86_400), "day");
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date);
}

function donorInitial(name: string) {
  return (name.trim().charAt(0) || "A").toLocaleUpperCase();
}

function DonationRow({
  donation,
  locale,
  copy,
  topDonationId,
}: {
  donation: FundraiserDonation;
  locale: string;
  copy: FundraiserDonationCopy;
  topDonationId: string | null;
}) {
  const anonymous = isAnonymousDonorName(donation.donor_name);
  const profile = anonymous ? null : donation.profile;
  const name = anonymous
    ? copy.anonymous
    : profile?.display_name || donation.donor_name?.trim() || "Anonymous";
  const hasCustomProfile = Boolean(profile?.display_name || profile?.avatar_url);
  const label = donation.id === topDonationId
    ? copy.topDonation
    : timeAgo(donation.created_at, locale, copy.justNow);

  return (
    <li className="flex min-h-[56px] items-center gap-3 py-2">
      <span
        aria-hidden="true"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-sm font-bold text-zinc-700"
      >
        {donorInitial(name)}
      </span>
      <div className="min-w-0 flex-1">
        {hasCustomProfile && profile ? (
          <Link
            href={`/profile/${profile.id}`}
            className="block truncate text-sm font-semibold text-zinc-950 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            {name}
          </Link>
        ) : (
          <p className="truncate text-sm font-semibold text-zinc-950">{name}</p>
        )}
        <p className="text-xs text-zinc-600">
          <span className="font-bold text-zinc-900">
            {formatAmount(donation.amount, donation.currency, locale)}
          </span>
          <span aria-hidden="true"> · </span>
          {label}
        </p>
      </div>
    </li>
  );
}

export default function FundraiserDonationPanel({
  fundraiserId,
  fundraiserSlug,
  fundraiserTitle,
  raised,
  goal,
  percentage,
  donationCount,
  currency,
  locale,
  recentDonations,
  topDonations,
  topDonationId,
  initialRecentHasMore,
  initialTopHasMore,
  copy,
}: {
  fundraiserId: string;
  fundraiserSlug: string;
  fundraiserTitle: string;
  raised: number;
  goal: number;
  percentage: number;
  donationCount: number;
  currency: string;
  locale: string;
  recentDonations: FundraiserDonation[];
  topDonations: FundraiserDonation[];
  topDonationId: string | null;
  initialRecentHasMore: boolean;
  initialTopHasMore: boolean;
  copy: FundraiserDonationCopy;
}) {
  const searchParams = useSearchParams();
  const urlDialogState = getDonationModalState(searchParams.toString());
  const urlModalOpen = urlDialogState.open;
  const urlModalTab = urlDialogState.tab;
  const [dialogState, setDialogState] = useState(urlDialogState);
  const { open: modalOpen, tab: activeTab } = dialogState;
  const [donations, setDonations] = useState(
    activeTab === "top" ? topDonations : recentDonations
  );
  const [hasMore, setHasMore] = useState(
    activeTab === "top" ? initialTopHasMore : initialRecentHasMore
  );
  const [loadedTab, setLoadedTab] = useState(activeTab);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const requestSequence = useRef(0);
  const pendingOpenTab = useRef<DonationModalTab>("all");
  const scrollArea = useRef<HTMLDivElement>(null);
  const loadSentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDialogState({ open: urlModalOpen, tab: urlModalTab });
  }, [urlModalOpen, urlModalTab]);

  useEffect(() => {
    const syncFromHistory = () => {
      setDialogState(getDonationModalState(window.location.search));
    };
    window.addEventListener("popstate", syncFromHistory);
    return () => window.removeEventListener("popstate", syncFromHistory);
  }, []);

  useEffect(() => {
    if (activeTab === loadedTab) return;
    requestSequence.current += 1;
    setDonations(activeTab === "top" ? topDonations : recentDonations);
    setHasMore(activeTab === "top" ? initialTopHasMore : initialRecentHasMore);
    setLoadedTab(activeTab);
    setLoadError(false);
    setLoading(false);
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
  }, [
    activeTab,
    initialRecentHasMore,
    initialTopHasMore,
    loadedTab,
    recentDonations,
    topDonations,
  ]);

  const updateUrl = useCallback((open: boolean, tab: DonationModalTab, replace = false) => {
    const href = getDonationModalHref(
      window.location.pathname,
      window.location.search,
      open,
      tab,
      window.location.hash
    );
    const state = window.history.state ?? {};
    if (open && !replace) {
      window.history.pushState({ ...state, fundraiserDonationsModalEntry: true }, "", href);
    } else {
      window.history.replaceState(state, "", href);
    }
  }, []);

  const handleOpenChange = useCallback((open: boolean) => {
    if (open) {
      const tab = pendingOpenTab.current;
      setDialogState({ open: true, tab });
      updateUrl(true, tab);
      return;
    }

    setDialogState((current) => ({ ...current, open: false }));
    if (window.history.state?.fundraiserDonationsModalEntry) {
      window.history.back();
    } else {
      updateUrl(false, activeTab, true);
    }
  }, [activeTab, updateUrl]);

  function changeTab(tab: DonationModalTab) {
    setDialogState({ open: true, tab });
    updateUrl(true, tab, true);
  }

  const loadMore = useCallback(async () => {
    if (loading || !hasMore) return;
    const requestId = ++requestSequence.current;
    setLoading(true);
    setLoadError(false);

    try {
      const params = new URLSearchParams({
        offset: String(donations.length),
        limit: String(DONATIONS_PAGE_SIZE),
        sort: activeTab === "top" ? "largest" : "newest",
      });
      const response = await fetch(
        `/api/fundraisers/${encodeURIComponent(fundraiserId)}/donors?${params}`
      );
      const data = (await response.json()) as {
        ok?: boolean;
        donations?: FundraiserDonation[];
        hasMore?: boolean;
      };
      if (!response.ok || !data.ok || !Array.isArray(data.donations)) {
        throw new Error("Donations could not be loaded.");
      }
      if (requestId !== requestSequence.current) return;

      setDonations((current) => {
        const currentIds = new Set(current.map((donation) => donation.id));
        return [
          ...current,
          ...data.donations!.filter((donation) => !currentIds.has(donation.id)),
        ];
      });
      setHasMore(Boolean(data.hasMore));
    } catch {
      if (requestId === requestSequence.current) setLoadError(true);
    } finally {
      if (requestId === requestSequence.current) setLoading(false);
    }
  }, [activeTab, donations.length, fundraiserId, hasMore, loading]);

  useEffect(() => {
    const root = scrollArea.current;
    const sentinel = loadSentinel.current;
    if (!modalOpen || !hasMore || loading || loadError || !root || !sentinel) return;
    if (!("IntersectionObserver" in window)) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) void loadMore();
      },
      { root, rootMargin: "180px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadError, loadMore, loading, modalOpen]);

  const modalDonations = donations;
  const noDonations = activeTab === "top" ? copy.noTopDonations : copy.noDonations;

  return (
    <Dialog open={modalOpen} onOpenChange={handleOpenChange}>
      <aside
        id="fundraiser-donations-preview"
        className="min-w-0 lg:sticky lg:top-24 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start"
      >
        <section
          id="main-donation-card"
          aria-label={copy.modalTitle}
          className="min-w-0 space-y-5 rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6"
        >
          <div className="flex items-center gap-4">
            <div className="shrink-0">
              <FundraiserProgressRing percentage={percentage} size={72} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <p className="min-w-0 text-xl font-black leading-tight tracking-tight text-zinc-950 sm:text-2xl">
                  {formatCompactMoney(raised, currency, locale)} {copy.raised}
                </p>
                <p className="min-w-0 text-sm font-medium leading-snug text-zinc-600 sm:text-base">
                  {copy.goalLine.replace("{amount}", formatCompactMoney(goal, currency, locale))}
                </p>
              </div>
              <LatestDonorTicker className="mt-1" />
            </div>
          </div>

          <div className="flex gap-2.5">
            <a
              href={`/fundraisers/${encodeURIComponent(fundraiserSlug)}/donate`}
              className="flex min-h-12 flex-1 items-center justify-center whitespace-nowrap rounded-full bg-lime-400 px-4 py-3 text-base font-black text-emerald-950 transition hover:bg-lime-300 active:scale-[0.98] sm:px-6"
            >
              {copy.donateNow}
            </a>
            <ShareFundraiserButton
              title={fundraiserTitle}
              labels={{
                share: copy.share,
                shareAriaLabel: copy.shareAriaLabel,
                copied: copy.linkCopied,
                failed: copy.linkCopyFailed,
              }}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-emerald-950 px-4 py-3 text-base font-black text-lime-400 transition hover:bg-emerald-900 active:scale-[0.98] sm:px-6"
            />
          </div>

          <div className="border-t border-zinc-200 pt-4">
            <p className="mb-2 text-sm font-bold text-zinc-800">
              {copy.recentDonations}
            </p>
            {recentDonations.length === 0 ? (
              <p className="py-2 text-sm text-zinc-600">{copy.noDonations}</p>
            ) : (
              <ul className="divide-y divide-zinc-100">
                {recentDonations.slice(0, 5).map((donation) => (
                  <DonationRow
                    key={donation.id}
                    donation={donation}
                    locale={locale}
                    copy={copy}
                    topDonationId={topDonationId}
                  />
                ))}
              </ul>
            )}
            {donationCount > 0 && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <DialogTrigger asChild>
                  <button
                    type="button"
                    onClick={() => { pendingOpenTab.current = "all"; }}
                    className="min-h-11 rounded-full border border-zinc-300 px-3 text-sm font-bold text-zinc-900 transition hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
                  >
                    {copy.seeAll}
                  </button>
                </DialogTrigger>
                <DialogTrigger asChild>
                  <button
                    type="button"
                    onClick={() => { pendingOpenTab.current = "top"; }}
                    className="min-h-11 rounded-full border border-zinc-300 px-3 text-sm font-bold text-zinc-900 transition hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
                  >
                    {copy.seeTop}
                  </button>
                </DialogTrigger>
              </div>
            )}
          </div>
        </section>
      </aside>

      <DialogContent
        showCloseButton={false}
        overlayClassName="motion-reduce:animate-none motion-reduce:transition-none"
        overlayStyle={{ zIndex: 100 }}
        aria-describedby="fundraiser-donations-description"
        style={{
          "--donations-popup-height": "calc(100dvh - 2rem - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))",
          "--donations-popup-desktop-height": "min(44rem, var(--donations-popup-height))",
          zIndex: 101,
          overflowY: "hidden",
        } as CSSProperties}
        className="z-[101] flex h-[var(--donations-popup-height)] max-h-[var(--donations-popup-height)] w-[calc(100%-1rem)] max-w-none flex-col gap-0 overflow-hidden rounded-2xl border-0 bg-white p-0 duration-200 motion-reduce:animate-none motion-reduce:transition-none sm:h-[var(--donations-popup-desktop-height)] sm:max-h-[var(--donations-popup-height)] sm:w-[calc(100%-3rem)] sm:max-w-2xl [&>button.absolute]:hidden"
      >
        <header className="flex min-h-16 shrink-0 items-center justify-between gap-4 px-5 pt-4 sm:px-7">
          <div className="flex min-w-0 items-center gap-2.5">
            <DialogTitle className="truncate text-2xl font-black tracking-tight text-zinc-950">
              {copy.modalTitle}
            </DialogTitle>
            <span className="shrink-0 rounded bg-zinc-100 px-2 py-0.5 text-xs font-bold text-zinc-700">
              {donationCount.toLocaleString(locale)}
            </span>
          </div>
          <DialogClose asChild>
            <button
              type="button"
              aria-label={copy.close}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-700 transition hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </DialogClose>
        </header>
        <DialogDescription id="fundraiser-donations-description" className="sr-only absolute">
          {copy.listDescription}
        </DialogDescription>

        <div role="tablist" aria-label={copy.modalTitle} className="flex shrink-0 gap-2 px-5 pb-3 pt-1 sm:px-7">
          {(["all", "top"] as const).map((tab) => (
            <button
              key={tab}
              id={`fundraiser-donations-tab-${tab}`}
              type="button"
              role="tab"
              aria-controls="fundraiser-donations-list"
              aria-selected={activeTab === tab}
              onClick={() => changeTab(tab)}
              className={`min-h-11 rounded-full px-4 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${
                activeTab === tab
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-700 hover:bg-zinc-100"
              }`}
            >
              {tab === "all" ? copy.all : copy.top}
            </button>
          ))}
        </div>

        <div
          id="fundraiser-donations-list"
          ref={scrollArea}
          role="tabpanel"
          aria-labelledby={`fundraiser-donations-tab-${activeTab}`}
          aria-label={activeTab === "all" ? copy.all : copy.top}
          tabIndex={0}
          className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-5 pb-3 scroll-smooth motion-reduce:scroll-auto sm:px-7"
        >
          {activeTab === "top" && (
            <p className="pb-2 pt-3 text-xs text-zinc-600">{copy.topCurrencyNote}</p>
          )}
          {modalDonations.length === 0 ? (
            <p className="py-8 text-center text-sm text-zinc-600">{noDonations}</p>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {modalDonations.map((donation) => (
                <DonationRow
                  key={donation.id}
                  donation={donation}
                  locale={locale}
                  copy={copy}
                  topDonationId={topDonationId}
                />
              ))}
            </ul>
          )}
          {hasMore && <div ref={loadSentinel} aria-hidden="true" className="h-2" />}
          {loading && (
            <p role="status" className="py-4 text-center text-sm text-zinc-600">
              {copy.loading}
            </p>
          )}
          {loadError && (
            <div className="flex items-center justify-center gap-3 py-4">
              <p role="alert" className="text-sm text-zinc-700">{copy.loadError}</p>
              <button
                type="button"
                onClick={() => void loadMore()}
                className="min-h-11 rounded-full border border-zinc-300 px-4 text-sm font-bold text-zinc-900 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
              >
                {copy.retry}
              </button>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-zinc-200 bg-white px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-7 sm:pb-5">
          <a
            href={`/fundraisers/${encodeURIComponent(fundraiserSlug)}/donate`}
            className="flex min-h-14 w-full items-center justify-center rounded-full bg-lime-400 px-6 py-3 text-base font-black text-emerald-950 transition hover:bg-lime-300 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2"
          >
            {copy.donateNow}
          </a>
        </div>
      </DialogContent>
    </Dialog>
  );
}
