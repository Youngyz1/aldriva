"use client";

import Image from "next/image";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  IconAlertCircle as AlertCircle,
  IconCheck as Check,
  IconCopy as Copy,
  IconHeart as Heart,
} from "@tabler/icons-react";
import { FaFacebookF, FaWhatsapp, FaXTwitter, FaLinkedinIn } from "react-icons/fa6";
import { useState } from "react";
import BrandMark from "@/components/BrandMark";
import FundraiserProgressRing from "@/components/fundraisers/FundraiserProgressRing";
import { formatMinorCurrency, parseMajorToMinor } from "@/lib/currency.mjs";
import { copyTextToClipboard } from "@/lib/clipboard";
import { safeImageSrc } from "@/lib/image-url";
import { calculateFundraisingPercentage } from "@/lib/fundraising-progress";

type FundraiserShareProps = {
  title: string;
  imageUrl?: string | null;
  organizerName: string;
  raised: number | string;
  goal: number | string;
  currency?: string;
  donateSlug?: string;
  hideButtons?: boolean;
  variant?: "default" | "hero";
};

export default function FundraiserShare({
  title,
  imageUrl,
  organizerName,
  raised,
  goal,
  currency = "USD",
  donateSlug,
  hideButtons = false,
  variant = "default",
}: FundraiserShareProps) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [imgError, setImgError] = useState(false);
  const locale = useLocale();
  const t = useTranslations("Fundraisers.sharing");

  const percentage = calculateFundraisingPercentage(raised, goal);
  const goalMinor = parseMajorToMinor(goal, currency);
  const raisedMinor = parseMajorToMinor(raised, currency);
  const remainingMinor = goalMinor === null || raisedMinor === null
    ? BigInt(0)
    : goalMinor > raisedMinor ? goalMinor - raisedMinor : BigInt(0);
  const goalRemaining = formatMinorCurrency(remainingMinor, currency, locale) ?? `0 ${currency}`;
  const safeSrc = !imgError ? safeImageSrc(imageUrl) : null;
  const isHero = variant === "hero";

  async function copyLink() {
    const succeeded = await copyTextToClipboard(window.location.href);
    setCopyStatus(succeeded ? "copied" : "failed");
    window.setTimeout(() => setCopyStatus("idle"), succeeded ? 1800 : 3000);
  }

  function openShare(target: "whatsapp" | "facebook" | "twitter" | "linkedin") {
    const encodedUrl = encodeURIComponent(window.location.href);
    const encodedTitle = encodeURIComponent(title);
    const links = {
      whatsapp: `https://wa.me/?text=${encodedTitle}%20${encodedUrl}`,
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      twitter: `https://twitter.com/intent/tweet?text=${encodedTitle}&url=${encodedUrl}`,
      linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
    };
    window.open(links[target], "_blank", "noopener,noreferrer");
  }

  const shareCardMarkup = (
    <article
      className={`relative mx-auto w-full max-w-[640px] overflow-hidden rounded-2xl bg-white ${
        isHero ? "h-[230px] sm:h-[240px]" : "aspect-[2/1] min-h-[160px]"
      }`}
    >
      <div className="absolute inset-y-0 left-0 z-10 flex w-[40%] min-w-0 flex-col p-2.5 sm:p-5">
        <div className="w-full min-w-0 overflow-hidden">
          <BrandMark className="h-5 w-full min-w-0 max-w-full overflow-hidden [&>img]:h-full [&>img]:max-w-full [&>img]:object-left sm:h-7" />
        </div>
        <h3 className="mt-1 w-[90%] min-w-0 line-clamp-3 break-words text-sm font-black leading-snug text-zinc-950 sm:mt-4 sm:text-xl">
          {title}
        </h3>
        <div className="mt-auto w-[90%] min-w-0">
          <p className="text-xs font-bold text-zinc-500 sm:text-sm">{t("organisedBy")}</p>
          <p className="line-clamp-2 break-words text-xs font-medium leading-snug text-zinc-800 sm:text-sm">
            {organizerName}
          </p>
        </div>
      </div>

      <div className="absolute left-[40%] top-0 h-[72%] w-[60%] overflow-hidden bg-emerald-50">
        {safeSrc ? (
          <Image
            src={safeSrc}
            alt={title}
            fill
            sizes="(max-width: 640px) 60vw, 384px"
            className="object-cover"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-lime-50">
            <BrandMark className="h-8 max-w-full [&>img]:h-full [&>img]:max-w-full sm:h-10" />
          </div>
        )}
      </div>

      <div
        className="absolute z-20"
        style={{ left: "calc(47% - 34px)", top: "calc(72% - 34px)" }}
      >
        <FundraiserProgressRing percentage={percentage} size={68} />
        <span
          aria-hidden="true"
          className="absolute left-1/2 top-0 z-10 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-lime-400 text-emerald-950"
        >
          <Heart className="h-4 w-4" fill="currentColor" />
        </span>
      </div>

      <div className="absolute bottom-[3%] right-[2%] z-20 flex w-[39%] flex-col items-start gap-1.5">
        <p className="max-w-full truncate rounded-full bg-lime-300 px-2.5 py-1 text-[10px] font-bold text-emerald-950 sm:px-3 sm:text-xs">
          {t("toGoal", { amount: goalRemaining })}
        </p>
        {donateSlug && (
          <Link
            href={`/fundraisers/${donateSlug}/donate`}
            className="max-w-full -rotate-2 truncate rounded-full bg-amber-300 px-3 py-1.5 text-xs font-black text-emerald-950 transition hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 active:scale-95 sm:px-4 sm:text-sm"
          >
            {t("donateNow")}
          </Link>
        )}
      </div>
    </article>
  );

  if (hideButtons) return shareCardMarkup;

  const copyLabel = copyStatus === "copied"
    ? t("linkCopied")
    : copyStatus === "failed"
      ? t("copyFailed")
      : t("copyLink");
  const shareButtonClass =
    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition hover:brightness-95 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2";

  return (
    <section id="fundraiser-sharing-section" className="border-b border-zinc-200 pb-8">
      <h2 className="break-words text-2xl font-bold text-zinc-950 sm:text-3xl">
        {t("title")}
      </h2>
      <p className="mt-2 text-sm leading-6 text-zinc-700 sm:text-base">
        {t("description")}
      </p>

      <div className="mt-5 rounded-3xl bg-lime-100 p-3 sm:mt-6 sm:p-6">
        {shareCardMarkup}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 sm:mt-6 sm:gap-3">
          <button
            type="button"
            onClick={copyLink}
            aria-label={copyLabel}
            title={copyLabel}
            className={`${shareButtonClass} border border-zinc-500 bg-zinc-200 text-zinc-700 hover:bg-zinc-300`}
          >
            {copyStatus === "copied" ? (
              <Check className="h-5 w-5" aria-hidden="true" />
            ) : copyStatus === "failed" ? (
              <AlertCircle className="h-5 w-5 text-red-600" aria-hidden="true" />
            ) : (
              <Copy className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => openShare("whatsapp")}
            aria-label={t("whatsapp")}
            title={t("whatsapp")}
            className={`${shareButtonClass} bg-emerald-700`}
          >
            <FaWhatsapp className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => openShare("facebook")}
            aria-label={t("facebook")}
            title={t("facebook")}
            className={`${shareButtonClass} bg-[#1877F2]`}
          >
            <FaFacebookF className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => openShare("twitter")}
            aria-label={t("x")}
            title={t("x")}
            className={`${shareButtonClass} bg-black`}
          >
            <FaXTwitter className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => openShare("linkedin")}
            aria-label={t("linkedin")}
            title={t("linkedin")}
            className={`${shareButtonClass} bg-[#0077B5]`}
          >
            <FaLinkedinIn className="h-5 w-5" aria-hidden="true" />
          </button>
          <span className="sr-only" aria-live="polite">
            {copyStatus === "copied" ? t("linkCopied") : copyStatus === "failed" ? t("copyFailed") : ""}
          </span>
        </div>
      </div>
    </section>
  );
}
