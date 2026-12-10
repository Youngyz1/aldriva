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

  const content = (
    <div className="min-h-[104px] flex flex-col justify-between rounded-[22px] border border-border p-4 sm:p-5 bg-card transition-colors hover:bg-muted/50">
      <div className="flex items-center justify-between gap-1">
        <span className="text-xs font-medium text-muted-foreground truncate">
          {label}
        </span>
        {currenciesExtra > 0 && (
        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
            +{currenciesExtra} curr
          </span>
        )}
      </div>

      <div className="my-0.5">
        <span className={`font-semibold tracking-tight text-foreground ${displayValue !== undefined ? "text-base break-words" : "text-2xl tabular-nums"}`}>
          {displayValue !== undefined ? formattedValue : (
            <CountUpMetric value={value} format={format} currency={currency} />
          )}
        </span>
      </div>

      <div className="flex items-center justify-between min-h-[16px] text-xs text-muted-foreground">
        {delta ? (
          <span
            className={`font-semibold flex items-center gap-0.5 ${
              delta.direction === "up"
                ? "text-emerald-700"
                : delta.direction === "down"
                ? "text-red-700"
                : "text-muted-foreground"
            }`}
          >
            <span>
              {delta.direction === "up" ? "↑" : delta.direction === "down" ? "↓" : "→"}
            </span>
            <span>{Math.abs(delta.value)}%</span>
          </span>
        ) : hint ? (
          <span className="text-xs text-muted-foreground truncate">{hint}</span>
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
