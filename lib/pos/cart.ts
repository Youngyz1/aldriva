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
  | { type: "REPLACE"; cart: Cart };

export type CartIssue = "empty" | "invalid_quantity" | "zero_total";

export type CartPreviewLine = {
  lineId: string;
  grossMinor: string;
  discountMinor: string;
  netMinor: string;
  taxMinor: string;
  totalMinor: string;
  stockWarning: null | { requested: string; available: string };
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

    const unitMinorText = line.priceOverrideMinor && isMinorText(line.priceOverrideMinor)
      ? line.priceOverrideMinor
      : line.catalogPriceMinor;
    if (!isMinorText(unitMinorText)) {
      issues.push("invalid_quantity");
      continue;
    }
    const discountMinorText = line.discountMinor && isMinorText(line.discountMinor)
      ? line.discountMinor
      : undefined;

    try {
      const unitPriceMinor = BigInt(unitMinorText);
      const qtyThousandths = parseQuantityToThousandths(qtyNorm.value);
      const discountMinor = discountMinorText ? BigInt(discountMinorText) : BigInt(0);
      const grossMinor = lineGrossMinor(unitPriceMinor, qtyThousandths);
      const taxLine = settings.pricesIncludeTax
        ? lineTaxInclusive({ unitPriceMinor, qtyThousandths, discountMinor, taxRateBps: rateBps })
        : lineTaxExclusive({ unitPriceMinor, qtyThousandths, discountMinor, taxRateBps: rateBps });

      // R2 (migration 303) sums: subtotal_minor += gross, discount_minor += discount,
      // tax_minor += tax, total_minor += line_total (per-line totals after tax rule).
      subtotal += grossMinor;
      discountTotal += discountMinor;
      taxTotal += taxLine.taxMinor;
      total += taxLine.lineTotalMinor;

      const stockCmp = compareQuantityToStock(qtyNorm.value, line.onHand);
      lines.push({
        lineId: line.lineId,
        grossMinor: grossMinor.toString(),
        discountMinor: discountMinor.toString(),
        netMinor: taxLine.netMinor.toString(),
        taxMinor: taxLine.taxMinor.toString(),
        totalMinor: taxLine.lineTotalMinor.toString(),
        stockWarning: stockCmp === "short" ? { requested: qtyNorm.value, available: line.onHand } : null,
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

export function buildSaleLinesFromCart(cart: Cart): PosSaleLineInput[] {
  const out: PosSaleLineInput[] = [];
  for (const line of cart.lines) {
    const qty = normalizeQuantityInput(line.quantity);
    if (!qty.ok) continue;
    const base: { itemId: string; quantity: string; unitPriceMinor?: string; discountMinor?: string } = {
      itemId: line.itemId,
      quantity: qty.value,
    };
    if (line.priceOverrideMinor && isMinorText(line.priceOverrideMinor)) {
      base.unitPriceMinor = line.priceOverrideMinor;
    }
    if (line.discountMinor && isMinorText(line.discountMinor)) {
      base.discountMinor = line.discountMinor;
    }
    out.push(base);
  }
  return out;
}
