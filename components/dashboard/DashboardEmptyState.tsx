"use client";

import Link from "next/link";

type Props = {
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
  /** Optional second action rendered under the primary link (e.g. Create invitation). */
  secondaryAction?: React.ReactNode;
};

export default function DashboardEmptyState({
  title,
  description,
  actionLabel,
  actionHref,
  secondaryAction,
}: Props) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-[22px] border border-dashed border-border bg-card/60 px-6 py-14 text-center sm:px-8 sm:py-20">
      <p className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">{title}</p>
      <p className="max-w-md text-xs text-muted-foreground sm:text-sm">{description}</p>
      {actionLabel && actionHref && (
        <Link
          href={actionHref}
          className="rounded-full bg-primary px-5 py-2.5 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90 sm:px-6 sm:py-3 sm:text-sm"
        >
          {actionLabel}
        </Link>
      )}
      {secondaryAction}
    </div>
  );
}
