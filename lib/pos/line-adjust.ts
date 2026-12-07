import { parseOpeningFloat } from "./open-shift-input.ts";

export const MAX_ADJ_DIGITS = 12;

export type AdjustmentParseResult =
  | { ok: true; minor: string | null }
  | { ok: false };

export function parseAdjustmentText(
  text: string,
  currency: string,
  maxDigits: number,
): AdjustmentParseResult {
  if (text.trim() === "") return { ok: true, minor: null };
  const parsed = parseOpeningFloat(text, currency);
  if (!parsed.ok) return { ok: false };
  if (parsed.minor.length > maxDigits) return { ok: false };
  return { ok: true, minor: parsed.minor };
}
