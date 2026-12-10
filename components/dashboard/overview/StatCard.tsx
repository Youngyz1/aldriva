/**
 * components/dashboard/overview/StatCard.tsx
 *
 * KPI tile matching docs/design/dashboard-overview/04-components.md §2.
 * Height target: 88px. Tabular nums, multi-currency badge, delta display.
 */

import Link from "next/link";
import { formatMoney } from "@/lib/money";
import { CountUpMetric } from "./CountUpMetric";

export interface StatCardProps {
  label: string;
  value: number;
  format: "count" | "money" | "percent" | "duration";
  currency?: string;
  delta?: { value: number; direction: "up" | "down" | "flat" } | null;
  href?: string;
  hint?: string;
  loading?: boolean;
  currenciesExtra?: number;
  displayValue?: string;
  tone?: "orange" | "dark" | "neutral";
}

export function StatCard({
  label,
  value,
  format,
  currency = "USD",
  delta,
  href,
  hint,
  loading = false,
  currenciesExtra = 0,
  displayValue,
  tone = "neutral",
}: StatCardProps) {
  if (loading) {
    return (
      <div className="min-h-[104px] flex flex-col justify-between rounded-[22px] border border-border p-4 sm:p-5 bg-card animate-pulse">
        <div className="h-3 w-20 bg-muted rounded" />
        <div className="h-7 w-28 bg-muted rounded my-1" />
        <div className="h-3 w-16 bg-muted rounded" />
      </div>
    );
  }

  let formattedValue: string;
  if (displayValue !== undefined) {
    formattedValue = displayValue;
  } else switch (format) {
    case "money":
      formattedValue = formatMoney(value, currency);
      break;
    case "percent":
      formattedValue = `${Math.round(value)}%`;
      break;
    case "duration":
      formattedValue = `${value}m`;
      break;
    case "count":
    default:
      formattedValue = value.toLocaleString();
      break;
  }

  const tileTone = tone === "orange"
    ? "border-transparent bg-primary text-primary-foreground hover:opacity-95"
    : tone === "dark"
    ? "border-transparent bg-zinc-950 text-white hover:bg-zinc-900 dark:bg-zinc-900 dark:text-zinc-100"
    : "border-border bg-card text-foreground hover:bg-muted/50";
  const mutedTone = tone === "neutral" ? "text-muted-foreground" : "text-current/75";

  const content = (
    <div className={`min-h-[116px] flex flex-col justify-between rounded-[22px] border p-4 sm:p-5 transition-colors ${tileTone}`}>
      <div className="flex items-start justify-between gap-1">
        <span className={`text-sm font-medium leading-snug ${mutedTone}`}>
          {label}
        </span>
        {currenciesExtra > 0 && (
        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 ${tone === "neutral" ? "bg-muted text-muted-foreground" : "bg-white/15 text-current"}`}>
            +{currenciesExtra} curr
          </span>
        )}
      </div>

      <div className="my-1">
        <span className={`font-semibold tracking-tight ${displayValue !== undefined ? "text-base break-words" : "text-2xl sm:text-3xl tabular-nums"}`}>
          {displayValue !== undefined ? formattedValue : (
            <CountUpMetric value={value} format={format} currency={currency} />
          )}
        </span>
      </div>

      <div className={`flex items-center justify-between min-h-[16px] text-xs ${mutedTone}`}>
        {delta && delta.value !== 0 ? (
          <span
            className={`font-semibold inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] ${
              tone !== "neutral"
                ? "bg-white/15 text-current"
                : delta.direction === "up"
                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                : delta.direction === "down"
                ? "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300"
                : "bg-muted text-muted-foreground"
            }`}
          >
            <span>
              {delta.direction === "up" ? "↑" : delta.direction === "down" ? "↓" : "→"}
            </span>
            <span>{Math.abs(delta.value).toFixed(1)}%</span>
          </span>
        ) : hint ? (
          <span className={`text-xs truncate ${mutedTone}`}>{hint}</span>
        ) : (
          <span />
        )}
      </div>
    </div>
  );

  if (href) {
    return (
      <Link href={href} className="block group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 rounded-[22px]">
        {content}
      </Link>
    );
  }

  return content;
}
