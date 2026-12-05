import { MoneyError, currencyExponent, minorToDecimalString, parseDecimalToMinor } from "./money.ts";

export type OpeningFloatResult =
  | { ok: true; minor: string }
  | { ok: false; reason: "empty" | "invalid" | "too_many_decimals" | "too_large" };

const MAX_MINOR_EXCLUSIVE = BigInt("1000000000000000000"); // 10^18

export function parseOpeningFloat(text: string, currency: string): OpeningFloatResult {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };

  // Reject spaces inside, minus sign, letters, and anything not digits with one optional . or ,
  if (/\s/.test(trimmed)) return { ok: false, reason: "invalid" };
  if (trimmed.includes("-") || trimmed.includes("+")) return { ok: false, reason: "invalid" };

  const commaCount = (trimmed.match(/,/g) ?? []).length;
  const dotCount = (trimmed.match(/\./g) ?? []).length;
  if (commaCount > 1 || dotCount > 1 || (commaCount === 1 && dotCount === 1)) {
    return { ok: false, reason: "invalid" };
  }
  if (!/^[0-9]+(?:[.,][0-9]+)?$/.test(trimmed)) {
    return { ok: false, reason: "invalid" };
  }

  const normalized = trimmed.replace(",", ".");
  const dotIndex = normalized.indexOf(".");
  const fractionDigits = dotIndex === -1 ? "" : normalized.slice(dotIndex + 1);

  let exponent: number;
  try {
    exponent = currencyExponent(currency);
  } catch {
    return { ok: false, reason: "invalid" };
  }

  if (fractionDigits.length > exponent) {
    return { ok: false, reason: "too_many_decimals" };
  }

  let minor: bigint;
  try {
    minor = parseDecimalToMinor(normalized, currency);
  } catch (e) {
    if (e instanceof MoneyError) {
      if (e.code === "pos_money_bad_decimals") return { ok: false, reason: "too_many_decimals" };
      return { ok: false, reason: "invalid" };
    }
    return { ok: false, reason: "invalid" };
  }

  if (minor < BigInt(0)) return { ok: false, reason: "invalid" };
  if (minor >= MAX_MINOR_EXCLUSIVE) return { ok: false, reason: "too_large" };

  return { ok: true, minor: minor.toString() };
}

export function formatMinorForDisplay(minor: string, currency: string): string | null {
  if (typeof minor !== "string" || !/^-?\d+$/.test(minor)) return null;
  try {
    return `${minorToDecimalString(BigInt(minor), currency)} ${currency}`;
  } catch {
    return null;
  }
}

