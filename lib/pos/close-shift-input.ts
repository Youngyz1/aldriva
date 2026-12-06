import { formatMinorForDisplay, parseOpeningFloat } from "./open-shift-input.ts";

export type CountedCashResult =
  | { ok: true; minor: string }
  | { ok: false; reason: "empty" | "invalid" };

export function parseCountedCash(text: string, currency: string): CountedCashResult {
  const parsed = parseOpeningFloat(text, currency);
  if (!parsed.ok) {
    if (parsed.reason === "empty") return { ok: false, reason: "empty" };
    return { ok: false, reason: "invalid" };
  }
  if (parsed.minor.length > 15) return { ok: false, reason: "invalid" };
  return { ok: true, minor: parsed.minor };
}

export type CloseNoteResult =
  | { ok: true; value: string | null }
  | { ok: false };

export function normalizeCloseNote(text: string): CloseNoteResult {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (trimmed.length < 3 || trimmed.length > 500) return { ok: false };
  return { ok: true, value: trimmed };
}

export function closeFingerprint(countedMinor: string, note: string | null): string {
  return JSON.stringify({ countedMinor, note });
}

export function formatSignedMinor(minor: string, currency: string): string | null {
  if (!/^-?\d+$/.test(minor)) return null;
  if (minor.startsWith("-")) {
    const abs = minor.slice(1);
    const formatted = formatMinorForDisplay(abs, currency);
    if (formatted === null) return null;
    return `-${formatted}`;
  }
  return formatMinorForDisplay(minor, currency);
}
