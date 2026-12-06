import { currencyExponent, minorToDecimalString } from "./money.ts";
import { parseOpeningFloat } from "./open-shift-input.ts";
import type { PosSalePaymentInput } from "./types.ts";

export type ParseTenderedResult =
  | { ok: true; minor: string }
  | { ok: false; reason: "empty" | "invalid" | "too_many_decimals" | "too_large" };

export type CashChangePreview =
  | { ok: true; tenderedMinor: string; changeMinor: string }
  | { ok: false; reason: "empty" | "invalid" | "too_many_decimals" | "too_large" | "short" };

export type PaymentMethod = "cash" | "card_external";

const MINOR_RE = /^\d{1,18}$/;

function isMinorText(value: string): boolean {
  return MINOR_RE.test(value);
}

export function parseTendered(text: string, currency: string): ParseTenderedResult {
  return parseOpeningFloat(text, currency);
}

export function previewCashChange(
  totalMinor: string,
  tenderedText: string,
  currency: string,
): CashChangePreview {
  if (!isMinorText(totalMinor)) return { ok: false, reason: "invalid" };

  const tendered = parseTendered(tenderedText, currency);
  if (!tendered.ok) return tendered;

  const total = BigInt(totalMinor);
  const tenderedBig = BigInt(tendered.minor);
  if (tenderedBig < total) return { ok: false, reason: "short" };

  return {
    ok: true,
    tenderedMinor: tendered.minor,
    changeMinor: (tenderedBig - total).toString(),
  };
}

export function exactTenderText(totalMinor: string, currency: string): string | null {
  if (!isMinorText(totalMinor)) return null;
  try {
    // Validate currency exponent exists (minorToDecimalString will also validate).
    currencyExponent(currency);
    return minorToDecimalString(BigInt(totalMinor), currency);
  } catch {
    return null;
  }
}

export function canSubmitPayment(input: {
  previewOk: boolean;
  method: PaymentMethod;
  tenderedText: string;
  totalMinor: string;
  currency: string;
}): boolean {
  if (!input.previewOk) return false;
  if (!isMinorText(input.totalMinor)) return false;
  if (BigInt(input.totalMinor) <= BigInt(0)) return false;

  if (input.method === "card_external") return true;

  const change = previewCashChange(input.totalMinor, input.tenderedText, input.currency);
  return change.ok;
}

export function buildPaymentInput(
  method: PaymentMethod,
  tenderedText: string,
  currency: string,
): PosSalePaymentInput | null {
  if (method === "card_external") {
    return { method: "card_external" };
  }

  const tendered = parseTendered(tenderedText, currency);
  if (!tendered.ok) return null;
  return { method: "cash", tenderedMinor: tendered.minor };
}
