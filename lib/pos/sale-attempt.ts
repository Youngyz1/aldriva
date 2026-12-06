import type { PosSaleLineInput, PosSalePaymentInput } from "./types.ts";

export type SaleAttempt = {
  key: string;
  fingerprint: string;
};

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(rec).sort()) {
      const v = rec[key];
      if (v === undefined) continue;
      out[key] = sortValue(v);
    }
    return out;
  }
  return value;
}

export function fingerprintSale(lines: PosSaleLineInput[], payment: PosSalePaymentInput): string {
  return JSON.stringify(sortValue({ lines, payment }));
}

export function resolveAttemptKey(
  stored: SaleAttempt | null,
  fingerprint: string,
  makeKey: () => string,
): { key: string; fingerprint: string; reused: boolean } {
  if (stored && stored.fingerprint === fingerprint && typeof stored.key === "string" && stored.key.length >= 16) {
    return { key: stored.key, fingerprint, reused: true };
  }
  return { key: makeKey(), fingerprint, reused: false };
}
