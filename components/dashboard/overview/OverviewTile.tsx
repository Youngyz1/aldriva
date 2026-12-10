"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";

export type OverviewTileTone = "orange" | "dark" | "neutral";

export function overviewTileMutedClass(tone: OverviewTileTone = "neutral"): string {
  return tone === "neutral" ? "text-muted-foreground" : "text-current/75";
}

export const OVERVIEW_TILE_COUNT_CLASS =
  "text-2xl sm:text-3xl font-semibold leading-none tracking-tight tabular-nums";

export const OVERVIEW_TILE_MONEY_CLASS =
  "whitespace-nowrap text-xl sm:text-2xl font-semibold leading-tight tracking-tight tabular-nums";

export interface OverviewTileProps {
  label: string;
  tone?: OverviewTileTone;
  index?: number;
  href?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Shared KPI tile used by restaurant, rental, and service Overviews so
 * height, padding, corners, label style, and number scale stay identical.
 */
export function OverviewTile({
  label,
  tone = "neutral",
  index = 0,
  href,
  className,
  children,
}: OverviewTileProps) {
  const reduceMotion = useReducedMotion();

  const tileTone =
    tone === "orange"
      ? "border-transparent bg-primary text-primary-foreground"
      : tone === "dark"
      ? "border-transparent bg-zinc-950 text-white dark:bg-zinc-900 dark:text-zinc-100"
      : "border-border bg-card text-card-foreground";

  const mutedTone = overviewTileMutedClass(tone);
  const hoverClass = href
    ? tone === "orange"
      ? "transition hover:opacity-95"
      : tone === "dark"
      ? "transition hover:bg-zinc-900 dark:hover:bg-zinc-800/90"
      : "transition hover:border-primary/40"
    : "";

  const content = (
    <>
      <p className={`text-sm font-medium leading-snug ${mutedTone}`}>{label}</p>
      {children}
    </>
  );

  const cls = `flex min-h-34 flex-col justify-between rounded-[22px] border p-4 sm:p-5 ${tileTone} ${hoverClass} ${className ?? ""}`.trim();

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0 } : { duration: 0.32, delay: index * 0.04 }}
      className={href ? undefined : cls}
    >
      {href ? (
        <Link href={href} className={cls}>
          {content}
        </Link>
      ) : (
        content
      )}
    </motion.div>
  );
}
