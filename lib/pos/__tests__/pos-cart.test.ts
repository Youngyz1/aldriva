import assert from "node:assert/strict";
import test from "node:test";

import { buildSaleLines } from "../input.ts";
import {
  MAX_CART_LINES,
  buildSaleLinesFromCart,
  cartReducer,
  createEmptyCart,
  toSellSettings,
} from "../cart.ts";
import type { PosCatalogItem } from "../types.ts";

function item(overrides: Partial<PosCatalogItem> = {}): PosCatalogItem {
  return {
    itemId: "11111111-1111-4111-8111-111111111111",
    name: "Coffee",
    sku: "COF-1",
    barcode: null,
    unit: "cup",
    priceOk: true,
    priceMinor: "1500",
    onHand: "10",
    ...overrides,
  };
}

test("cartReducer ADD_ITEM adds a new line with quantity 1", () => {
  const cart = cartReducer(createEmptyCart(), { type: "ADD_ITEM", item: item() });
  assert.equal(cart.lines.length, 1);
  assert.deepEqual(cart.lines[0], {
    lineId: "11111111-1111-4111-8111-111111111111",
    itemId: "11111111-1111-4111-8111-111111111111",
    name: "Coffee",
    sku: "COF-1",
    unit: "cup",
    catalogPriceMinor: "1500",
    onHand: "10",
    quantity: "1",
  });
});

test("cartReducer ADD_ITEM on same item increments quantity", () => {
  let cart = createEmptyCart();
  cart = cartReducer(cart, { type: "ADD_ITEM", item: item() });
  cart = cartReducer(cart, { type: "ADD_ITEM", item: item() });
  assert.equal(cart.lines.length, 1);
  assert.equal(cart.lines[0]?.quantity, "2");
});

test("cartReducer ADD_ITEM ignores item when priceOk is false or priceMinor is null", () => {
  const a = cartReducer(createEmptyCart(), { type: "ADD_ITEM", item: item({ priceOk: false }) });
  const b = cartReducer(createEmptyCart(), { type: "ADD_ITEM", item: item({ priceMinor: null }) });
  assert.equal(a.lines.length, 0);
  assert.equal(b.lines.length, 0);
});

test("cartReducer caps cart at 100 distinct lines", () => {
  let cart = createEmptyCart();
  for (let i = 0; i < MAX_CART_LINES; i++) {
    cart = cartReducer(cart, {
      type: "ADD_ITEM",
      item: item({ itemId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name: `Item ${i}` }),
    });
  }
  assert.equal(cart.lines.length, 100);
  cart = cartReducer(cart, {
    type: "ADD_ITEM",
    item: item({ itemId: "ffffffff-ffff-4fff-8fff-ffffffffffff", name: "Overflow" }),
  });
  assert.equal(cart.lines.length, 100);
  assert.equal(cart.lines.some((l) => l.itemId === "ffffffff-ffff-4fff-8fff-ffffffffffff"), false);
});

test("cartReducer SET_QTY, STEP_QTY, REMOVE_LINE, CLEAR", () => {
  let cart = cartReducer(createEmptyCart(), { type: "ADD_ITEM", item: item() });
  cart = cartReducer(cart, { type: "SET_QTY", lineId: item().itemId, quantity: "3" });
  assert.equal(cart.lines[0]?.quantity, "3");
  cart = cartReducer(cart, { type: "STEP_QTY", lineId: item().itemId, delta: 1 });
  assert.equal(cart.lines[0]?.quantity, "4");
  cart = cartReducer(cart, { type: "STEP_QTY", lineId: item().itemId, delta: -1 });
  assert.equal(cart.lines[0]?.quantity, "3");
  const removed = cartReducer(cart, { type: "REMOVE_LINE", lineId: item().itemId });
  assert.equal(removed.lines.length, 0);
  const cleared = cartReducer(cart, { type: "CLEAR" });
  assert.deepEqual(cleared, createEmptyCart());
});

test("buildSaleLinesFromCart omits unset unitPriceMinor/discountMinor and has no kind field", () => {
  let cart = cartReducer(createEmptyCart(), { type: "ADD_ITEM", item: item() });
  cart = cartReducer(cart, { type: "SET_QTY", lineId: item().itemId, quantity: "2" });
  const lines = buildSaleLinesFromCart(cart, "USD");
  assert.deepEqual(lines, [{ itemId: item().itemId, quantity: "2" }]);
  assert.equal("unitPriceMinor" in lines[0]!, false);
  assert.equal("discountMinor" in lines[0]!, false);
  assert.equal("kind" in (lines[0] as Record<string, unknown>), false);
});

test("buildSaleLinesFromCart includes only set override/discount and output passes buildSaleLines", () => {
  const cart = {
    lines: [
      {
        lineId: "11111111-1111-4111-8111-111111111111",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Coffee",
        sku: null,
        unit: null,
        catalogPriceMinor: "1500",
        onHand: "10",
        quantity: "1.5",
        priceOverrideMinor: "1400",
        discountMinor: "100",
      },
    ],
  };
  const lines = buildSaleLinesFromCart(cart, "USD");
  assert.deepEqual(lines, [
    {
      itemId: "11111111-1111-4111-8111-111111111111",
      quantity: "1.5",
      unitPriceMinor: "1400",
      discountMinor: "100",
    },
  ]);
  const built = buildSaleLines(lines);
  assert.equal(built.ok, true);
});

test("toSellSettings maps action settings shape", () => {
  assert.deepEqual(
    toSellSettings({
      currency: "USD",
      prices_include_tax: true,
      tax_rate_bps: 750,
      tax_label: "VAT",
    }),
    { currency: "USD", pricesIncludeTax: true, taxRateBps: 750, taxLabel: "VAT" },
  );
});

test("cartReducer REPLACE swaps cart lines", () => {
  const base = cartReducer(createEmptyCart(), { type: "ADD_ITEM", item: item() });
  const replacement = {
    lines: [
      {
        lineId: "22222222-2222-4222-8222-222222222222",
        itemId: "22222222-2222-4222-8222-222222222222",
        name: "Tea",
        sku: null,
        unit: "cup",
        catalogPriceMinor: "800",
        onHand: "5",
        quantity: "2",
      },
    ],
  };
  const next = cartReducer(base, { type: "REPLACE", cart: replacement });
  assert.deepEqual(next, replacement);
  assert.notEqual(next, replacement); // reducer returns a new cart object shape
});

test("cartReducer SET_DISCOUNT and SET_PRICE update line text fields", () => {
  let cart = cartReducer(createEmptyCart(), { type: "ADD_ITEM", item: item() });
  cart = cartReducer(cart, { type: "SET_DISCOUNT", lineId: item().itemId, text: "5.00" });
  cart = cartReducer(cart, { type: "SET_PRICE", lineId: item().itemId, text: "12.00" });
  assert.equal(cart.lines[0]?.discountText, "5.00");
  assert.equal(cart.lines[0]?.priceText, "12.00");
});

test("cartReducer SET_DISCOUNT is ignored on custom lines", () => {
  let cart = cartReducer(createEmptyCart(), { type: "ADD_CUSTOM", lineId: "22222222-2222-4222-8222-222222222222", name: "Custom", priceMinor: "500" });
  cart = cartReducer(cart, { type: "SET_DISCOUNT", lineId: "22222222-2222-4222-8222-222222222222", text: "1.00" });
  assert.equal(cart.lines[0]?.discountText, undefined);
});

test("cartReducer ADD_CUSTOM creates custom line and respects 100-line cap", () => {
  let cart = createEmptyCart();
  cart = cartReducer(cart, { type: "ADD_CUSTOM", lineId: "22222222-2222-4222-8222-222222222222", name: "Service", priceMinor: "2500" });
  assert.equal(cart.lines.length, 1);
  assert.deepEqual(cart.lines[0], {
    lineId: "22222222-2222-4222-8222-222222222222",
    itemId: "22222222-2222-4222-8222-222222222222",
    name: "Service",
    sku: null,
    unit: null,
    catalogPriceMinor: "2500",
    onHand: "0",
    quantity: "1",
    kind: "custom",
  });

  let full = createEmptyCart();
  for (let i = 0; i < MAX_CART_LINES; i++) {
    full = cartReducer(full, { type: "ADD_CUSTOM", lineId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name: `C${i}`, priceMinor: "100" });
  }
  assert.equal(full.lines.length, 100);
  full = cartReducer(full, { type: "ADD_CUSTOM", lineId: "ffffffff-ffff-4fff-8fff-ffffffffffff", name: "Overflow", priceMinor: "100" });
  assert.equal(full.lines.length, 100);
});

test("buildSaleLinesFromCart emits custom line shape and omits zero discount", () => {
  const cart = {
    lines: [
      {
        lineId: "11111111-1111-4111-8111-111111111111",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Coffee",
        sku: null,
        unit: null,
        catalogPriceMinor: "1500",
        onHand: "10",
        quantity: "2",
        discountText: "0",
      },
      {
        lineId: "22222222-2222-4222-8222-222222222222",
        itemId: "22222222-2222-4222-8222-222222222222",
        name: "Delivery",
        sku: null,
        unit: null,
        catalogPriceMinor: "500",
        onHand: "0",
        quantity: "1",
        kind: "custom" as const,
      },
    ],
  };
  const lines = buildSaleLinesFromCart(cart, "USD");
  assert.deepEqual(lines, [
    { itemId: "11111111-1111-4111-8111-111111111111", quantity: "2" },
    { kind: "custom", name: "Delivery", quantity: "1", unitPriceMinor: "500" },
  ]);
});

test("buildSaleLinesFromCart skips lines with invalid adjustments", () => {
  const cart = {
    lines: [
      {
        lineId: "11111111-1111-4111-8111-111111111111",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Coffee",
        sku: null,
        unit: null,
        catalogPriceMinor: "1500",
        onHand: "10",
        quantity: "1",
        discountText: "abc",
      },
    ],
  };
  const lines = buildSaleLinesFromCart(cart, "USD");
  assert.deepEqual(lines, []);
});

test("buildSaleLinesFromCart parses discountText with currency (NGN)", () => {
  const cart = {
    lines: [
      {
        lineId: "11111111-1111-4111-8111-111111111111",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Coffee",
        sku: null,
        unit: null,
        catalogPriceMinor: "1500",
        onHand: "10",
        quantity: "1",
        discountText: "5",
      },
    ],
  };
  const lines = buildSaleLinesFromCart(cart, "NGN");
  assert.deepEqual(lines, [
    { itemId: "11111111-1111-4111-8111-111111111111", quantity: "1", discountMinor: "500" },
  ]);
});

test("buildSaleLinesFromCart keeps line when discountText is cleared (empty string)", () => {
  const cart = {
    lines: [
      {
        lineId: "11111111-1111-4111-8111-111111111111",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Coffee",
        sku: null,
        unit: null,
        catalogPriceMinor: "1500",
        onHand: "10",
        quantity: "1",
        discountText: "",
      },
    ],
  };
  const lines = buildSaleLinesFromCart(cart, "USD");
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], { itemId: "11111111-1111-4111-8111-111111111111", quantity: "1" });
  assert.equal("discountMinor" in (lines[0] as Record<string, unknown>), false);
});

test("buildSaleLinesFromCart parses priceText override with currency", () => {
  const cart = {
    lines: [
      {
        lineId: "11111111-1111-4111-8111-111111111111",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Coffee",
        sku: null,
        unit: null,
        catalogPriceMinor: "1500",
        onHand: "10",
        quantity: "1",
        priceText: "30",
      },
    ],
  };
  const lines = buildSaleLinesFromCart(cart, "USD");
  assert.deepEqual(lines, [
    { itemId: "11111111-1111-4111-8111-111111111111", quantity: "1", unitPriceMinor: "3000" },
  ]);
});

test("buildSaleLinesFromCart skips invalid discountText and returns fewer lines than cart", () => {
  const cart = {
    lines: [
      {
        lineId: "11111111-1111-4111-8111-111111111111",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Coffee",
        sku: null,
        unit: null,
        catalogPriceMinor: "1500",
        onHand: "10",
        quantity: "1",
        discountText: "abc",
      },
    ],
  };
  const lines = buildSaleLinesFromCart(cart, "USD");
  assert.equal(lines.length < cart.lines.length, true);
});
