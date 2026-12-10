"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  IconCheck as Check,
  IconExternalLink as ExternalLink,
  IconPencil as Pencil,
  IconShare2 as Share2,
} from "@tabler/icons-react";

export default function FundraiserHeaderActions({
  fundraiserId,
  slug,
}: {
  fundraiserId: string;
  slug: string;
  title?: string;
  hasDonations?: boolean;
}) {
  const t = useTranslations("Overview.fundraiserOverview");
  const [copied, setCopied] = useState(false);

  async function handleShare() {
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/fundraisers/${slug}`
        : `/fundraisers/${slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={handleShare}
        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground transition hover:bg-muted sm:text-sm"
      >
        {copied ? <Check className="h-4 w-4 text-primary" /> : <Share2 className="h-4 w-4" />}
        <span>{copied ? t("copied") : t("share")}</span>
      </button>
      <Link
        href={`/fundraisers/${slug}`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground transition hover:bg-muted sm:text-sm"
      >
        <ExternalLink className="h-4 w-4" />
        <span>{t("viewPage")}</span>
      </Link>
      <Link
        href={`/fundraisers/edit/${fundraiserId}`}
        className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-95 sm:text-sm"
      >
        <Pencil className="h-4 w-4" />
        <span>{t("edit")}</span>
      </Link>
    </div>
  );
}
