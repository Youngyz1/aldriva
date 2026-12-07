import type { Cart, CartLine } from "./cart.ts";
import type { PaymentMethod } from "./payment.ts";
import type { SaleAttempt } from "./sale-attempt.ts";
import { normalizeQuantityInput } from "./cart-math.ts";

const STORAGE_VERSION = 1 as const;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const MAX_STORED_CART_LINES = 100;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MINOR_RE = /^\d{1,18}$/;
const QTY_RE = /^\d{1,11}(?:\.\d{1,3})?$/;

export type StoredPaymentDraft = {
  method: PaymentMethod;
  tenderedText: string;
};

export type CartStorageRecord = {
  v: 1;
  savedAt: number;
  lines: CartLine[];
  payment: StoredPaymentDraft | null;
  attempt: SaleAttempt | null;
};

export type ParsedCartRecord = {
  cart: Cart;
  dropped: number;
  payment: StoredPaymentDraft | null;
  attempt: SaleAttempt | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function cleanText(value: unknown, maxLen: number): string | null {
  if (!isString(value)) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function cleanOptionalText(value: unknown, maxLen: number): string | null {
  if (value === null || value === undefined) return null;
  if (!isString(value)) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function isUuid(value: unknown): value is string {
  return isString(value) && UUID_RE.test(value);
}

function isMinorText(value: unknown): value is string {
  return isString(value) && MINOR_RE.test(value);
}

function isQtyText(value: unknown): value is string {
  return isString(value) && QTY_RE.test(value);
}

function parseStoredPayment(value: unknown): StoredPaymentDraft | null {
  if (!isRecord(value)) return null;
  const method = value.method;
  if (method !== "cash" && method !== "card_external") return null;
  const tenderedText = isString(value.tenderedText) ? value.tenderedText.slice(0, 30) : "";
  return { method, tenderedText };
}

function parseStoredAttempt(value: unknown): SaleAttempt | null {
  if (!isRecord(value)) return null;
  const key = value.key;
  const fingerprint = value.fingerprint;
  if (!isString(key) || key.length < 16 || key.length > 200) return null;
  if (!isString(fingerprint) || fingerprint.length < 1 || fingerprint.length > 20000) return null;
  return { key, fingerprint };
}

function parseStoredLine(value: unknown): CartLine | null {
  if (!isRecord(value)) return null;
  const lineId = isUuid(value.lineId) ? value.lineId : null;
  const itemId = isUuid(value.itemId) ? value.itemId : null;
  const name = cleanText(value.name, 200);
  const catalogPriceMinor = isMinorText(value.catalogPriceMinor) ? value.catalogPriceMinor : null;
  const onHand = isQtyText(value.onHand) ? value.onHand : null;
  const rawQuantity = isString(value.quantity) && value.quantity.length <= 20 ? value.quantity : null;
  const quantityResult = rawQuantity !== null ? normalizeQuantityInput(rawQuantity) : null;
  const quantity = quantityResult && quantityResult.ok ? quantityResult.value : null;

  if (!lineId || !itemId || !name || !catalogPriceMinor || !onHand || !quantity) return null;

  const kind = value.kind === "custom" ? "custom" : undefined;
  if (kind === "custom" && itemId !== lineId) return null;
  if (kind === "custom" && onHand !== "0") return null;

  const sku = cleanOptionalText(value.sku, 100);
  const unit = cleanOptionalText(value.unit, 50);
  const discountText = isString(value.discountText) ? value.discountText.slice(0, 30) : undefined;
  const priceText = isString(value.priceText) ? value.priceText.slice(0, 30) : undefined;

  // Never restore legacy priceOverrideMinor or discountMinor.
  const out: CartLine = {
    lineId,
    itemId,
    name,
    sku,
    unit,
    catalogPriceMinor,
    onHand,
    quantity,
  };
  if (kind) out.kind = kind;
  if (discountText !== undefined && discountText !== "") out.discountText = discountText;
  if (priceText !== undefined && priceText !== "") out.priceText = priceText;
  return out;
}

export function cartStorageKey(businessId: string, registerId: string, shiftId: string): string {
  return `aldriva:pos:cart:v1:${businessId}:${registerId}:${shiftId}`;
}

export function serializeCartRecord(input: {
  savedAt: number;
  cart: Cart;
  payment: StoredPaymentDraft | null;
  attempt: SaleAttempt | null;
}): string {
  const lines: CartLine[] = input.cart.lines.slice(0, MAX_STORED_CART_LINES).map((l) => {
    const out: CartLine = {
      lineId: l.lineId,
      itemId: l.itemId,
      name: l.name,
      sku: l.sku,
      unit: l.unit,
      catalogPriceMinor: l.catalogPriceMinor,
      onHand: l.onHand,
      quantity: l.quantity,
      // legacy priceOverrideMinor and discountMinor intentionally omitted
    };
    if (l.kind === "custom") out.kind = "custom";
    if (typeof l.discountText === "string" && l.discountText.length > 0) {
      out.discountText = l.discountText.slice(0, 30);
    }
    if (typeof l.priceText === "string" && l.priceText.length > 0) {
      out.priceText = l.priceText.slice(0, 30);
    }
    return out;
  });

  const record: CartStorageRecord = {
    v: STORAGE_VERSION,
    savedAt: input.savedAt,
    lines,
    payment: input.payment
      ? { method: input.payment.method, tenderedText: input.payment.tenderedText.slice(0, 30) }
      : null,
    attempt: input.attempt
      ? { key: input.attempt.key, fingerprint: input.attempt.fingerprint }
      : null,
  };
  return JSON.stringify(record);
}

export function parseCartRecord(raw: string | null, nowMs: number): ParsedCartRecord | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.v !== STORAGE_VERSION) return null;
  if (typeof parsed.savedAt !== "number" || !Number.isFinite(parsed.savedAt)) return null;
  if (nowMs - parsed.savedAt > MAX_AGE_MS) return null;
  if (parsed.savedAt > nowMs + 5 * 60 * 1000) return null; // future-dated beyond 5 min

  const rawLines = Array.isArray(parsed.lines) ? parsed.lines : null;
  if (!rawLines) return null;

  const lines: CartLine[] = [];
  let dropped = 0;
  for (const entry of rawLines) {
    const line = parseStoredLine(entry);
    if (!line) {
      dropped += 1;
      continue;
    }
    if (lines.length >= MAX_STORED_CART_LINES) {
      dropped += 1;
      continue;
    }
    // dedupe by lineId (keep first)
    if (lines.some((l) => l.lineId === line.lineId)) {
      dropped += 1;
      continue;
    }
    lines.push(line);
  }

  return {
    cart: { lines },
    dropped,
    payment: parseStoredPayment(parsed.payment),
    attempt: parseStoredAttempt(parsed.attempt),
  };
}

export function shouldPurgeRecord(raw: string | null, nowMs: number): boolean {
  if (raw === null) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return true;
  }
  if (!isRecord(parsed)) return true;
  if (parsed.v !== STORAGE_VERSION) return true;
  if (typeof parsed.savedAt !== "number" || !Number.isFinite(parsed.savedAt)) return true;
  if (nowMs - parsed.savedAt > MAX_AGE_MS) return true;
  return false;
}

function getStorage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadCartRecord(key: string, nowMs: number): ParsedCartRecord | null {
  try {
    const storage = getStorage();
    if (!storage) return null;
    const raw = storage.getItem(key);
    if (raw === null) return null;
    if (shouldPurgeRecord(raw, nowMs)) {
      try {
        storage.removeItem(key);
      } catch {
        /* ignore */
      }
      return null;
    }
    return parseCartRecord(raw, nowMs);
  } catch {
    return null;
  }
}

export function saveCartRecord(key: string, record: CartStorageRecord): void {
  try {
    const storage = getStorage();
    if (!storage) return;
    storage.setItem(key, JSON.stringify(record));
  } catch {
    /* ignore */
  }
}

export function removeCartRecord(key: string): void {
  try {
    const storage = getStorage();
    if (!storage) return;
    storage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function purgeStaleCartRecords(prefix: string, nowMs: number): void {
  try {
    const storage = getStorage();
    if (!storage) return;
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const raw = storage.getItem(k);
      if (shouldPurgeRecord(raw, nowMs)) keysToRemove.push(k);
    }
    for (const k of keysToRemove) {
      try {
        storage.removeItem(k);
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}
