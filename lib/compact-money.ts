import {
  currencyExponent,
  formatExactCurrency,
  formatMinorCurrency,
  normalizeCurrency,
  parseMajorToMinor,
} from "@/lib/currency.mjs";

const COMPACT_THRESHOLDS = [
  BigInt(1_000_000_000_000),
  BigInt(1_000_000_000),
  BigInt(1_000_000),
  BigInt(1_000),
];

function formatExactCompactMajor(minor: bigint, currency: string, locale: string) {
  const exponent = currencyExponent(currency);
  if (exponent === null || minor < BigInt(0)) return null;
  const scale = BigInt(10) ** BigInt(exponent);
  const threshold = COMPACT_THRESHOLDS.find((value) => minor >= value * scale);
  if (!threshold) {
    if (minor % scale === BigInt(0)) {
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }).format(minor / scale);
    }
    return formatMinorCurrency(minor, currency, locale);
  }

  const thresholdMinor = threshold * scale;
  const roundedTenths = (minor * BigInt(10) + thresholdMinor / BigInt(2)) / thresholdMinor;
  const compactWhole = roundedTenths / BigInt(10);
  const compactFraction = roundedTenths % BigInt(10);
  const compactMajor = compactWhole * threshold;
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    notation: "compact",
    compactDisplay: "short",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  const parts = formatter.formatToParts(compactMajor);
  const compactIndex = parts.findIndex((part) => part.type === "compact");
  if (compactFraction !== BigInt(0) && compactIndex >= 0) {
    const decimal = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).formatToParts(BigInt(0)).find((part) => part.type === "decimal")?.value ?? ".";
    const fractionDigit = new Intl.NumberFormat(locale, {
      useGrouping: false,
      maximumFractionDigits: 0,
    }).format(compactFraction);
    const precedingSpace = parts[compactIndex - 1]?.type === "literal" ? 1 : 0;
    parts.splice(
      compactIndex - precedingSpace,
      0,
      { type: "decimal", value: decimal },
      { type: "fraction", value: fractionDigit }
    );
  }
  return parts.map((part) => part.value).join("");
}

/** Exact currency formatting for compact fundraiser summaries and mobile bars. */
export function formatCompactMoney(
  amount: number | string | null | undefined,
  currency: string | null | undefined = "USD",
  locale = "en-US"
): string {
  const code = normalizeCurrency(currency) ?? "USD";
  const resolvedLocale = locale || "en-US";
  const minor = parseMajorToMinor(amount ?? "0", code);
  if (minor !== null) {
    return formatExactCompactMajor(minor, code, resolvedLocale) ?? `${code} ${amount ?? "0"}`;
  }
  return formatExactCurrency(amount ?? "0", currency || "USD", resolvedLocale) ?? `0 ${currency || "USD"}`;
}
