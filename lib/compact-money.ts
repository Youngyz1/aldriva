import { normalizeMoneyCurrency } from "@/lib/money";

/** Currency formatting that stays readable in compact summaries and mobile bars. */
export function formatCompactMoney(
  amount: number | string | null | undefined,
  currency: string | null | undefined = "USD",
  locale = "en-US"
): string {
  const parsed = Number(amount ?? 0);
  const value = Number.isFinite(parsed) ? parsed : 0;
  const code = normalizeMoneyCurrency(currency) ?? "USD";
  const compact = Math.abs(value) >= 1_000;
  const resolvedLocale = locale || "en-US";
  let currencyFractionDigits = 2;
  try {
    currencyFractionDigits = new Intl.NumberFormat(resolvedLocale, {
      style: "currency",
      currency: code,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    currencyFractionDigits = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  }
  const formatterOptions: Intl.NumberFormatOptions = {
    style: "currency",
    currency: code,
    notation: compact ? "compact" : "standard",
    compactDisplay: "short",
    minimumFractionDigits: compact || Number.isInteger(value) ? 0 : currencyFractionDigits,
    maximumFractionDigits: compact ? 1 : Number.isInteger(value) ? 0 : currencyFractionDigits,
  };

  try {
    return new Intl.NumberFormat(locale || "en-US", formatterOptions).format(value);
  } catch {
    return new Intl.NumberFormat("en-US", formatterOptions).format(value);
  }
}
