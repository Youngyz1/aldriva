import type { PosCatalogItem, PosSaleLineInput } from "./types.ts";
import {
  lineGrossMinor,
  lineTaxExclusive,
  lineTaxInclusive,
  parseQuantityToThousandths,
} from "./money.ts";
import {
  addQuantityText,
  compareQuantityToStock,
  normalizeQuantityInput,
  stepQuantity,
} from "./cart-math.ts";
import { MAX_ADJ_DIGITS, parseAdjustmentText } from "./line-adjust.ts";

export const MAX_CART_LINES = 100;

export type CartLine = {
  lineId: string;
  itemId: string;
  name: string;
  sku: string | null;
  unit: string | null;
  catalogPriceMinor: string;
  onHand: string;
  quantity: string;
  kind?: "custom";
  discountText?: string;
  priceText?: string;
  priceOverrideMinor?: string;
  discountMinor?: string;
};

export type Cart = {
  lines: CartLine[];
};

export type SellSettings = {
  currency: string;
  pricesIncludeTax: boolean;
  taxRateBps: number;
  taxLabel: string | null;
};

export type CartAction =
  | { type: "ADD_ITEM"; item: PosCatalogItem }
  | { type: "SET_QTY"; lineId: string; quantity: string }
  | { type: "STEP_QTY"; lineId: string; delta: 1 | -1 }
  | { type: "REMOVE_LINE"; lineId: string }
  | { type: "CLEAR" }
  | { type: "REPLACE"; cart: Cart }
  | { type: "SET_DISCOUNT"; lineId: string; text: string }
  | { type: "SET_PRICE"; lineId: string; text: string }
  | { type: "ADD_CUSTOM"; lineId: string; name: string; priceMinor: string };

export type CartIssue = "empty" | "invalid_quantity" | "zero_total" | "invalid_adjustment" | "discount_too_large";

export type CartPreviewLine = {
  lineId: string;
  grossMinor: string;
  discountMinor: string;
  netMinor: string;
  taxMinor: string;
  totalMinor: string;
  stockWarning: null | { requested: string; available: string };
  adjustmentIssue: "invalid_adjustment" | "discount_too_large" | null;
};

export type CartPreview = {
  ok: boolean;
  issues: CartIssue[];
  lines: CartPreviewLine[];
  subtotalMinor: string;
  discountTotalMinor: string;
  taxTotalMinor: string;
  totalMinor: string;
};

export function createEmptyCart(): Cart {
  return { lines: [] };
}

export function toSellSettings(settings: {
  currency: string;
  prices_include_tax: boolean;
  tax_rate_bps: number;
  tax_label: string | null;
}): SellSettings {
  return {
    currency: settings.currency,
    pricesIncludeTax: settings.prices_include_tax,
    taxRateBps: settings.tax_rate_bps,
    taxLabel: settings.tax_label,
  };
}

function isMinorText(value: string | undefined): value is string {
  return typeof value === "string" && /^\d{1,18}$/.test(value);
}

function resolveUnitMinor(line: CartLine, currency: string): { ok: true; minor: string } | { ok: false } {
  if (line.priceText !== undefined) {
    const parsed = parseAdjustmentText(line.priceText, currency, MAX_ADJ_DIGITS);
    if (!parsed.ok) return { ok: false };
    if (parsed.minor !== null) {
      if (!isMinorText(parsed.minor)) return { ok: false };
      return { ok: true, minor: parsed.minor };
    }
    // cleared -> fall back
  } else if (line.priceOverrideMinor && isMinorText(line.priceOverrideMinor)) {
    return { ok: true, minor: line.priceOverrideMinor };
  }

  if (!isMinorText(line.catalogPriceMinor)) return { ok: false };
  return { ok: true, minor: line.catalogPriceMinor };
}

function resolveDiscountMinor(line: CartLine, currency: string): { ok: true; minor: string | null } | { ok: false } {
  if (line.discountText !== undefined) {
    const parsed = parseAdjustmentText(line.discountText, currency, MAX_ADJ_DIGITS);
    if (!parsed.ok) return { ok: false };
    if (parsed.minor === null) return { ok: true, minor: null };
    if (!isMinorText(parsed.minor)) return { ok: false };
    if (parsed.minor === "0") return { ok: true, minor: null };
    return { ok: true, minor: parsed.minor };
  }
  if (line.discountMinor && isMinorText(line.discountMinor) && line.discountMinor !== "0") {
    return { ok: true, minor: line.discountMinor };
  }
  return { ok: true, minor: null };
}

export function cartReducer(cart: Cart, action: CartAction): Cart {
  switch (action.type) {
    case "ADD_ITEM": {
      const item = action.item;
      if (!item.priceOk || item.priceMinor === null) return cart;
      const existing = cart.lines.find((l) => l.lineId === item.itemId);
      if (existing) {
        return {
          lines: cart.lines.map((l) =>
            l.lineId === item.itemId ? { ...l, quantity: addQuantityText(l.quantity, "1") } : l,
          ),
        };
      }
      if (cart.lines.length >= MAX_CART_LINES) return cart;
      const newLine: CartLine = {
        lineId: item.itemId,
        itemId: item.itemId,
        name: item.name,
        sku: item.sku,
        unit: item.unit,
        catalogPriceMinor: item.priceMinor,
        onHand: item.onHand,
        quantity: "1",
      };
      return { lines: [...cart.lines, newLine] };
    }
    case "SET_QTY": {
      return {
        lines: cart.lines.map((l) =>
          l.lineId === action.lineId ? { ...l, quantity: action.quantity } : l,
        ),
      };
    }
    case "STEP_QTY": {
      return {
        lines: cart.lines.map((l) => {
          if (l.lineId !== action.lineId) return l;
          return { ...l, quantity: stepQuantity(l.quantity, action.delta) };
        }),
      };
    }
    case "REMOVE_LINE": {
      return { lines: cart.lines.filter((l) => l.lineId !== action.lineId) };
    }
    case "CLEAR":
      return createEmptyCart();
    case "REPLACE":
      return { lines: Array.isArray(action.cart?.lines) ? action.cart.lines : [] };
    case "SET_DISCOUNT": {
      return {
        lines: cart.lines.map((l) => {
          if (l.lineId !== action.lineId) return l;
          if (l.kind === "custom") return l;
          return { ...l, discountText: action.text };
        }),
      };
    }
    case "SET_PRICE": {
      return {
        lines: cart.lines.map((l) =>
          l.lineId === action.lineId ? { ...l, priceText: action.text } : l,
        ),
      };
    }
    case "ADD_CUSTOM": {
      if (cart.lines.length >= MAX_CART_LINES) return cart;
      const newLine: CartLine = {
        lineId: action.lineId,
        itemId: action.lineId,
        name: action.name,
        sku: null,
        unit: null,
        catalogPriceMinor: action.priceMinor,
        onHand: "0",
        quantity: "1",
        kind: "custom",
      };
      return { lines: [...cart.lines, newLine] };
    }
    default:
      return cart;
  }
}

export function previewCart(cart: Cart, settings: SellSettings): CartPreview {
  const issues: CartIssue[] = [];
  const lines: CartPreviewLine[] = [];

  if (cart.lines.length === 0) {
    issues.push("empty");
    return {
      ok: false,
      issues,
      lines: [],
      subtotalMinor: "0",
      discountTotalMinor: "0",
      taxTotalMinor: "0",
      totalMinor: "0",
    };
  }

  let subtotal = BigInt(0);
  let discountTotal = BigInt(0);
  let taxTotal = BigInt(0);
  let total = BigInt(0);
  const rateBps = BigInt(settings.taxRateBps);

  for (const line of cart.lines) {
    const qtyNorm = normalizeQuantityInput(line.quantity);
    if (!qtyNorm.ok) {
      issues.push("invalid_quantity");
      continue;
    }

    const unitRes = resolveUnitMinor(line, settings.currency);
    const discountRes = resolveDiscountMinor(line, settings.currency);
    if (!unitRes.ok || !discountRes.ok) {
      issues.push("invalid_adjustment");
      lines.push({
        lineId: line.lineId,
        grossMinor: "0",
        discountMinor: "0",
        netMinor: "0",
        taxMinor: "0",
        totalMinor: "0",
        stockWarning: null,
        adjustmentIssue: "invalid_adjustment",
      });
      continue;
    }

    try {
      const unitPriceMinor = BigInt(unitRes.minor);
      const qtyThousandths = parseQuantityToThousandths(qtyNorm.value);
      const discountMinor = discountRes.minor ? BigInt(discountRes.minor) : BigInt(0);
      const grossMinor = lineGrossMinor(unitPriceMinor, qtyThousandths);

      if (discountMinor > grossMinor) {
        issues.push("discount_too_large");
        lines.push({
          lineId: line.lineId,
          grossMinor: grossMinor.toString(),
          discountMinor: discountMinor.toString(),
          netMinor: "0",
          taxMinor: "0",
          totalMinor: "0",
          stockWarning: null,
          adjustmentIssue: "discount_too_large",
        });
        continue;
      }

      const taxLine = settings.pricesIncludeTax
        ? lineTaxInclusive({ unitPriceMinor, qtyThousandths, discountMinor, taxRateBps: rateBps })
        : lineTaxExclusive({ unitPriceMinor, qtyThousandths, discountMinor, taxRateBps: rateBps });

      // R2 (migration 303) sums: subtotal_minor += gross, discount_minor += discount,
      // tax_minor += tax, total_minor += line_total (per-line totals after tax rule).
      subtotal += grossMinor;
      discountTotal += discountMinor;
      taxTotal += taxLine.taxMinor;
      total += taxLine.lineTotalMinor;

      const stockCmp = line.kind === "custom" ? "equal" : compareQuantityToStock(qtyNorm.value, line.onHand);
      lines.push({
        lineId: line.lineId,
        grossMinor: grossMinor.toString(),
        discountMinor: discountMinor.toString(),
        netMinor: taxLine.netMinor.toString(),
        taxMinor: taxLine.taxMinor.toString(),
        totalMinor: taxLine.lineTotalMinor.toString(),
        stockWarning: stockCmp === "short" ? { requested: qtyNorm.value, available: line.onHand } : null,
        adjustmentIssue: null,
      });
    } catch {
      issues.push("invalid_quantity");
      continue;
    }
  }

  if (subtotal === BigInt(0) && discountTotal === BigInt(0) && taxTotal === BigInt(0) && total === BigInt(0) && lines.length === 0 && !issues.includes("empty")) {
    // all lines invalid
  }
  if (lines.length > 0 && total === BigInt(0)) {
    issues.push("zero_total");
  }

  const ok = issues.length === 0 && lines.length > 0;
  return {
    ok,
    issues,
    lines,
    subtotalMinor: subtotal.toString(),
    discountTotalMinor: discountTotal.toString(),
    taxTotalMinor: taxTotal.toString(),
    totalMinor: total.toString(),
  };
}

export function buildSaleLinesFromCart(cart: Cart, currency: string): PosSaleLineInput[] {
  const out: PosSaleLineInput[] = [];
  for (const line of cart.lines) {
    const qty = normalizeQuantityInput(line.quantity);
    if (!qty.ok) continue;

    const cur = currency;

    const unitRes = resolveUnitMinor(line, cur);
    const discountRes = resolveDiscountMinor(line, cur);
    if (!unitRes.ok || !discountRes.ok) continue;

    // Also reject discount > gross (same as preview)
    const discountMinorText = discountRes.minor;
    if (discountMinorText) {
      try {
        const gross = lineGrossMinor(BigInt(unitRes.minor), parseQuantityToThousandths(qty.value));
        if (BigInt(discountMinorText) > gross) continue;
      } catch {
        continue;
      }
    }

    if (line.kind === "custom") {
      out.push({
        kind: "custom",
        name: line.name,
        quantity: qty.value,
        unitPriceMinor: unitRes.minor,
      });
      continue;
    }

    const base: { itemId: string; quantity: string; unitPriceMinor?: string; discountMinor?: string } = {
      itemId: line.itemId,
      quantity: qty.value,
    };
    if (line.priceText !== undefined) {
      const parsed = parseAdjustmentText(line.priceText, cur, MAX_ADJ_DIGITS);
      if (parsed.ok && parsed.minor !== null) {
        base.unitPriceMinor = parsed.minor;
      }
      // if cleared (null) or absent legacy handled below
    } else if (line.priceOverrideMinor && isMinorText(line.priceOverrideMinor)) {
      base.unitPriceMinor = line.priceOverrideMinor;
    }
    if (discountMinorText) {
      base.discountMinor = discountMinorText;
    }
    out.push(base);
  }
  return out;
}
