/**
 * lib/pos/cart-math.ts
 *
 * Pure cart quantity helpers. Text in, text out. No Number/parseFloat.
 * BigInt is used only for exact integer arithmetic on thousandths.
 */

const QTY_RE = /^\d{1,11}(?:\.\d{1,3})?$/;

export type NormalizeQuantityResult =
  | { ok: true; value: string }
  | { ok: false };

function isZeroQuantity(value: string): boolean {
  return /^(?:0+)(?:\.0+)?$/.test(value);
}

function parseThousandths(value: string): bigint | null {
  if (!QTY_RE.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  const frac3 = (frac + "000").slice(0, 3);
  try {
    return BigInt(whole) * BigInt(1000) + BigInt(frac3);
  } catch {
    return null;
  }
}

function formatThousandths(thousandths: bigint): string {
  const sign = thousandths < BigInt(0) ? "-" : "";
  const abs = thousandths < BigInt(0) ? -thousandths : thousandths;
  const whole = abs / BigInt(1000);
  const frac = (abs % BigInt(1000)).toString().padStart(3, "0");
  const trimmed = frac.replace(/0+$/, "");
  return trimmed.length === 0 ? `${sign}${whole.toString()}` : `${sign}${whole.toString()}.${trimmed}`;
}

export function normalizeQuantityInput(raw: string): NormalizeQuantityResult {
  const trimmed = raw.trim().replace(/,/g, ".");
  if (!QTY_RE.test(trimmed)) return { ok: false };
  if (isZeroQuantity(trimmed)) return { ok: false };
  // canonicalize (remove leading zeros except single zero before dot handled by regex, trim trailing frac zeros)
  const thousandths = parseThousandths(trimmed);
  if (thousandths === null || thousandths <= BigInt(0)) return { ok: false };
  return { ok: true, value: formatThousandths(thousandths) };
}

export function stepQuantity(q: string, delta: 1 | -1): string {
  const normalized = normalizeQuantityInput(q);
  if (!normalized.ok) return q;
  const current = parseThousandths(normalized.value);
  if (current === null) return q;
  const next = current + (delta === 1 ? BigInt(1000) : -BigInt(1000));
  if (next <= BigInt(0)) return normalized.value;
  return formatThousandths(next);
}

export function compareQuantityToStock(
  requested: string,
  onHand: string,
): "ok" | "short" | "unknown" {
  const req = normalizeQuantityInput(requested);
  // onHand may be "0", "12.000" etc; allow zero
  const onHandTrimmed = onHand.trim();
  if (!req.ok) return "unknown";
  if (!QTY_RE.test(onHandTrimmed)) return "unknown";
  const reqTh = parseThousandths(req.value);
  const onHandTh = parseThousandths(onHandTrimmed);
  if (reqTh === null || onHandTh === null) return "unknown";
  return reqTh > onHandTh ? "short" : "ok";
}

export function addQuantityText(a: string, b: string): string {
  const na = normalizeQuantityInput(a);
  const nb = normalizeQuantityInput(b);
  if (!na.ok || !nb.ok) return a;
  const aa = parseThousandths(na.value);
  const bb = parseThousandths(nb.value);
  if (aa === null || bb === null) return a;
  const sum = aa + bb;
  if (sum <= BigInt(0)) return a;
  return formatThousandths(sum);
}
