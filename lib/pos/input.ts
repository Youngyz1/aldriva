import type { PosSaleLineInput, PosSalePaymentInput } from "./types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MINOR_RE = /^\d{1,18}$/;
const QTY_RE = /^\d{1,11}(?:\.\d{1,3})?$/;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

export function validateIdempotencyKey(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (v.length < 16 || v.length > 200) return null;
  if (/\s/.test(v)) return null;
  return v;
}

export function validateMinorText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (!MINOR_RE.test(v)) return null;
  return v;
}

export function validateQuantityText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (!QTY_RE.test(v)) return null;
  // must be greater than zero
  if (/^0+(?:\.0+)?$/.test(v)) return null;
  return v;
}

function isCustomLine(line: PosSaleLineInput): line is { kind: "custom"; name: string; quantity: string; unitPriceMinor: string } {
  return (line as { kind?: string }).kind === "custom";
}

export function buildSaleLines(
  lines: PosSaleLineInput[],
): { ok: true; value: unknown[] } | { ok: false } {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 200) return { ok: false };
  const out: unknown[] = [];
  for (const line of lines) {
    if (!line || typeof line !== "object") return { ok: false };
    if (isCustomLine(line)) {
      const name = typeof line.name === "string" ? line.name.trim() : "";
      const quantity = validateQuantityText(line.quantity);
      const unitPriceMinor = validateMinorText(line.unitPriceMinor);
      if (!name || name.length > 200 || !quantity || !unitPriceMinor) return { ok: false };
      out.push({
        kind: "custom",
        name,
        quantity,
        unit_price_minor: unitPriceMinor,
      });
      continue;
    }

    const itemLine = line as { itemId?: unknown; quantity?: unknown; unitPriceMinor?: unknown; discountMinor?: unknown };
    if (!isUuid(itemLine.itemId)) return { ok: false };
    const quantity = validateQuantityText(itemLine.quantity);
    if (!quantity) return { ok: false };
    const payload: Record<string, string> = {
      item_id: itemLine.itemId,
      quantity,
    };
    if (itemLine.unitPriceMinor !== undefined) {
      const up = validateMinorText(itemLine.unitPriceMinor);
      if (!up) return { ok: false };
      payload.unit_price_minor = up;
    }
    if (itemLine.discountMinor !== undefined) {
      const dm = validateMinorText(itemLine.discountMinor);
      if (!dm) return { ok: false };
      payload.discount_minor = dm;
    }
    out.push(payload);
  }
  return { ok: true, value: out };
}

export function buildSalePayment(
  p: PosSalePaymentInput,
): { ok: true; value: Record<string, string> } | { ok: false } {
  if (!p || typeof p !== "object") return { ok: false };
  if (p.method === "cash") {
    const tendered = validateMinorText(p.tenderedMinor);
    if (!tendered) return { ok: false };
    return { ok: true, value: { method: "cash", tendered_minor: tendered } };
  }
  if (p.method === "card_external") {
    // no tendered field
    return { ok: true, value: { method: "card_external" } };
  }
  return { ok: false };
}

export function clampLimit(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  const n = Math.trunc(v);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

export function clampOffset(v: unknown, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return min;
  const n = Math.trunc(v);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

export function cleanQuery(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 100);
}

