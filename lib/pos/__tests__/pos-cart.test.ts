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
  const lines = buildSaleLinesFromCart(cart);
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
  const lines = buildSaleLinesFromCart(cart);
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
