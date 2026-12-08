"use client";

import { IconAlertCircle as AlertCircle, IconCheck as Check, IconShare2 as Share2 } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { copyTextToClipboard } from "@/lib/clipboard";
import FundraiserProgressRing from "@/components/fundraisers/FundraiserProgressRing";
import { LatestDonorTicker } from "@/components/fundraisers/FundraiserDonationTicker";
import { formatCompactMoney } from "@/lib/compact-money";

export function ShareFundraiserButton({
  title,
  className = "",
  tabIndex,
  labels,
}: {
  title: string;
  className?: string;
  tabIndex?: number;
  labels?: {
    share?: string;
    shareAriaLabel?: string;
    copied?: string;
    failed?: string;
  };
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function handleShare() {
    const url = window.location.href;

    if (navigator.share) {
      try {
        await navigator.share({ title, url });
        return;
      } catch {
        // Fall back to copy if the native share sheet is cancelled or unavailable.
      }
    }

    const succeeded = await copyTextToClipboard(url);
    setStatus(succeeded ? "copied" : "failed");
    window.setTimeout(() => setStatus("idle"), succeeded ? 1800 : 3000);
  }

  return (
    <button
      type="button"
      onClick={handleShare}
      className={className}
      tabIndex={tabIndex}
      aria-label={
        status === "failed"
          ? labels?.failed ?? "Copy failed — long-press the link to copy manually"
          : labels?.shareAriaLabel ?? "Share this fundraiser"
      }
    >
      {status === "copied" ? (
        <Check className="h-4 w-4" />
      ) : status === "failed" ? (
        <AlertCircle className="h-4 w-4 text-red-500" />
      ) : (
        <Share2 className="h-4 w-4" />
      )}
      <span>
        {status === "copied"
          ? labels?.copied ?? "Link copied!"
          : status === "failed"
            ? labels?.failed ?? "Failed to copy"
            : labels?.share ?? "Share"}
      </span>
    </button>
  );
}

export default function FundraiserFloatingActions({
  title,
  slug,
  raised,
  goal,
  percentage,
  currency,
  donationCardId = "main-donation-card",
  donorPreviewId = "fundraiser-donations-preview",
  shareSectionId = "fundraiser-sharing-section",
  variant = "default",
}: {
  title: string;
  slug: string;
  raised: number | string;
  goal: number | string;
  percentage: number;
  currency: string;
  donationCount?: number;
  donationCardId?: string;
  donorPreviewId?: string;
  shareSectionId?: string;
  variant?: "default" | "green";
}) {
  const [isFloatingVisible, setIsFloatingVisible] = useState(false);
  const [isDonationPopupOpen, setIsDonationPopupOpen] = useState(false);
  const isGreen = variant === "green";
  const locale = useLocale();
  const t = useTranslations("Fundraisers.publicDonationPanel");
  const showBar = isFloatingVisible && !isDonationPopupOpen;

  useEffect(() => {
    const syncPopupState = () => {
      setIsDonationPopupOpen(Boolean(document.getElementById("fundraiser-donations-list")));
    };
    syncPopupState();
    const observer = new MutationObserver(syncPopupState);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const donationCard = document.getElementById(donationCardId);
    const donorPreview = document.getElementById(donorPreviewId);
    const shareSection = document.getElementById(shareSectionId);
    if (!donationCard || !("IntersectionObserver" in window)) {
      setIsFloatingVisible(false);
      return;
    }

    let hasSeenDonationCard = false;
    let donorPreviewIsVisible = false;
    let shareSectionIsVisible = false;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === donationCard && entry.isIntersecting) {
            hasSeenDonationCard = true;
          }
          if (entry.target === donorPreview) {
            donorPreviewIsVisible = entry.isIntersecting;
          }
          if (entry.target === shareSection) {
            shareSectionIsVisible = entry.isIntersecting;
          }
        }

        const donationCardIsAboveViewport =
          donationCard.getBoundingClientRect().bottom <= 0;
        setIsFloatingVisible(
          hasSeenDonationCard && donationCardIsAboveViewport &&
          !donorPreviewIsVisible && !shareSectionIsVisible
        );
      },
      { threshold: 0 }
    );

    observer.observe(donationCard);
    if (donorPreview) observer.observe(donorPreview);
    if (shareSection) observer.observe(shareSection);

    return () => observer.disconnect();
  }, [donationCardId, donorPreviewId, shareSectionId]);

  return (
    <div
      data-campaign-floating-actions
      data-visible={showBar}
      className={`fixed inset-x-3 bottom-3 z-40 rounded-2xl border border-zinc-200 bg-white px-3 pt-3 shadow-[0_4px_24px_rgba(15,23,42,0.14)] transition-[transform,opacity] duration-300 ease-out will-change-transform motion-reduce:transition-none md:hidden ${
        showBar
          ? "translate-y-0 opacity-100 pointer-events-auto"
          : "translate-y-full opacity-0 pointer-events-none"
      }`}
      style={{
        paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))",
      }}
      aria-hidden={!showBar}
    >
      <div className="mx-auto flex max-w-xl flex-col gap-3">
        <div className="flex items-center gap-3">
          <div className="shrink-0">
            <FundraiserProgressRing percentage={percentage} size={52} />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <p className="min-w-0 text-base font-semibold leading-tight text-zinc-950 sm:text-lg">
                {t("barRaised", { amount: formatCompactMoney(raised, currency, locale) })}
              </p>
              <p className="min-w-0 text-xs font-medium leading-tight text-zinc-500 sm:text-sm">
                {t("barGoal", { amount: formatCompactMoney(goal, currency, locale) })}
              </p>
            </div>
            <LatestDonorTicker tabIndex={showBar ? 0 : -1} />
          </div>
        </div>

        <div className="flex gap-3">
          <a
            href={`/fundraisers/${slug}/donate`}
            tabIndex={showBar ? 0 : -1}
            className={
              isGreen
                ? "flex h-12 min-h-12 flex-1 items-center justify-center rounded-full bg-lime-400 px-3 text-sm font-black text-emerald-950 shadow-sm transition hover:bg-lime-300 active:scale-[0.98]"
                : "flex h-12 min-h-12 flex-1 items-center justify-center rounded-full bg-brand-300 px-3 text-sm font-black text-brand-900 shadow-sm transition hover:bg-brand-400 active:scale-[0.98]"
            }
          >
            {t("donateNow")}
          </a>
          <ShareFundraiserButton
            title={title}
            tabIndex={showBar ? 0 : -1}
            labels={{ share: t("share"), shareAriaLabel: t("shareAriaLabel") }}
            className={
              isGreen
                ? "flex h-12 min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-emerald-950 px-3 text-sm font-black text-lime-400 shadow-sm transition hover:bg-emerald-900 active:scale-[0.98]"
                : "flex h-12 min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-brand-900 px-3 text-sm font-black text-brand-300 shadow-sm transition hover:bg-brand-950 active:scale-[0.98]"
            }
          />
        </div>
      </div>
    </div>
  );
}
