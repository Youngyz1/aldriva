"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatCompactMoney } from "@/lib/compact-money";

export type FundraiserLatestDonation = {
  id: string;
  name: string;
  amount: number | string | null;
  currency: string;
};

type TickerContextValue = {
  donations: FundraiserLatestDonation[];
  donationCount: number;
  activeIndex: number;
  showingCount: boolean;
  reducedMotion: boolean;
  isFading: boolean;
};

const TickerContext = createContext<TickerContextValue | null>(null);

export function FundraiserDonationTickerProvider({
  donations,
  donationCount,
  children,
}: {
  donations: FundraiserLatestDonation[];
  donationCount: number;
  children: ReactNode;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [showingCount, setShowingCount] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const [popupOpen, setPopupOpen] = useState(false);
  const [touchPaused, setTouchPaused] = useState(false);
  const [isFading, setIsFading] = useState(false);
  const touchTimer = useRef<number | null>(null);
  const showingCountRef = useRef(true);
  const activeIndexRef = useRef(0);

  const pauseForTouch = useCallback(() => {
    setTouchPaused(true);
    if (touchTimer.current !== null) window.clearTimeout(touchTimer.current);
    touchTimer.current = null;
  }, []);

  const resumeAfterTouch = useCallback(() => {
    if (touchTimer.current !== null) window.clearTimeout(touchTimer.current);
    touchTimer.current = window.setTimeout(() => {
      setTouchPaused(false);
      touchTimer.current = null;
    }, 4_000);
  }, []);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(preference.matches);
    update();
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const update = () => setPageVisible(document.visibilityState === "visible");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useEffect(() => {
    const update = () => setPopupOpen(Boolean(document.getElementById("fundraiser-donations-list")));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    document.addEventListener("touchstart", pauseForTouch, { passive: true });
    document.addEventListener("touchend", resumeAfterTouch, { passive: true });
    document.addEventListener("touchcancel", resumeAfterTouch, { passive: true });
    return () => {
      document.removeEventListener("touchstart", pauseForTouch);
      document.removeEventListener("touchend", resumeAfterTouch);
      document.removeEventListener("touchcancel", resumeAfterTouch);
    };
  }, [pauseForTouch, resumeAfterTouch]);

  useEffect(() => () => {
    if (touchTimer.current !== null) window.clearTimeout(touchTimer.current);
  }, []);

  useEffect(() => {
    if (donations.length < 2 || reducedMotion) {
      setIsFading(false);
      return;
    }
    if (!pageVisible || popupOpen || touchPaused) {
      setIsFading(false);
      return;
    }

    let holdTimer: number | null = null;
    let fadeOutTimer: number | null = null;
    let fadeInTimer: number | null = null;

    const scheduleNext = () => {
      holdTimer = window.setTimeout(() => {
        setIsFading(true);
        fadeOutTimer = window.setTimeout(() => {
          if (showingCountRef.current) {
            showingCountRef.current = false;
            activeIndexRef.current = 0;
            setShowingCount(false);
            setActiveIndex(0);
          } else {
            activeIndexRef.current = (activeIndexRef.current + 1) % donations.length;
            setActiveIndex(activeIndexRef.current);
          }
          fadeInTimer = window.setTimeout(() => {
            setIsFading(false);
            scheduleNext();
          }, 16);
        }, 140);
      }, 4_000);
    };
    scheduleNext();

    return () => {
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      if (fadeOutTimer !== null) window.clearTimeout(fadeOutTimer);
      if (fadeInTimer !== null) window.clearTimeout(fadeInTimer);
    };
  }, [donations.length, pageVisible, popupOpen, reducedMotion, touchPaused]);

  return (
    <TickerContext.Provider
      value={{
        donations,
        donationCount,
        activeIndex: donations.length ? activeIndex % donations.length : 0,
        showingCount,
        reducedMotion,
        isFading,
      }}
    >
      {children}
    </TickerContext.Provider>
  );
}

export function LatestDonorTicker({
  className = "",
  tabIndex,
}: {
  className?: string;
  tabIndex?: number;
}) {
  const context = useContext(TickerContext);
  if (!context) throw new Error("LatestDonorTicker requires FundraiserDonationTickerProvider.");

  const t = useTranslations("Fundraisers.publicDonationPanel");
  const locale = useLocale();
  const showCount =
    context.reducedMotion ||
    context.donations.length === 0 ||
    (context.donations.length > 1 && context.showingCount);
  const donor = context.donations[context.activeIndex];

  const amount = donor
    ? formatCompactMoney(donor.amount, donor.currency, locale)
    : "";
  const text = showCount
    ? t("donationCount", { count: context.donationCount })
    : t("latestDonation", { name: donor?.name ?? "", amount });
  const accessibleName = showCount
    ? text
    : t("latestDonationAriaLabel", { name: donor?.name ?? "", amount });

  function openAllDonations() {
    const root = document.getElementById("fundraiser-donations-preview");
    const seeAll = Array.from(root?.querySelectorAll("button") ?? []).find(
      (button) => button.textContent?.trim() === t("seeAll")
    );
    seeAll?.click();
  }

  return (
    <button
      type="button"
      tabIndex={tabIndex}
      aria-live="off"
      aria-label={accessibleName}
      onClick={openAllDonations}
      className={`h-6 min-h-6 w-full overflow-hidden truncate whitespace-nowrap text-left text-sm font-medium leading-6 text-zinc-800 transition-opacity duration-150 motion-reduce:transition-none focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${context.isFading && !context.reducedMotion ? "opacity-0" : "opacity-100"} ${className}`}
    >
      {text}
    </button>
  );
}
