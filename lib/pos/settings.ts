import { CURRENCY_EXPONENTS } from "./money.ts";

export function normalizePosCurrency(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const c = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) return null;
  if (!CURRENCY_EXPONENTS.has(c)) return null;
  return c;
}

/** Parse a decimal percent string to integer basis points using BigInt/string math only. */
export function percentStringToBps(input: string): number | null {
  const s = input.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.(\d{1,2}))?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const frac2 = (frac + "00").slice(0, 2);
  const bps = BigInt(whole) * BigInt(100) + BigInt(frac2);
  if (bps < BigInt(0) || bps > BigInt(10000)) return null;
  return Number(bps);
}

export function bpsToPercentString(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const frac = Math.abs(bps % 100);
  if (frac === 0) return String(whole);
  const fracStr = String(frac).padStart(2, "0");
  return `${whole}.${fracStr.replace(/0$/, "")}`;
}
