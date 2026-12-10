import assert from "node:assert/strict";
import test from "node:test";

import { resolveScanMatch, isCashierOnlyPosLanding } from "../scan-match.ts";
import { cartReducer, createEmptyCart } from "../cart.ts";
import type { PosCatalogItem } from "../types.ts";

function item(partial: Partial<PosCatalogItem> & { itemId: string; name: string }): PosCatalogItem {
  return {
    sku: null,
    barcode: null,
    unit: null,
    priceOk: true,
    priceMinor: "100",
    onHand: "5",
    ...partial,
  };
}

test("resolveScanMatch returns exact match by barcode (case-insensitive)", () => {
  const items = [item({ itemId: "1", name: "A", barcode: "ABC-123" }), item({ itemId: "2", name: "B", barcode: "XYZ" })];
  const r = resolveScanMatch(items, "abc-123");
  assert.equal(r.kind, "exact");
  if (r.kind === "exact") assert.equal(r.item.itemId, "1");
});

test("resolveScanMatch returns exact match by SKU", () => {
  const items = [item({ itemId: "1", name: "A", sku: "SKU-9" })];
  const r = resolveScanMatch(items, "sku-9");
  assert.equal(r.kind, "exact");
  if (r.kind === "exact") assert.equal(r.item.itemId, "1");
});

test("resolveScanMatch returns none when there is no exact match", () => {
  const items = [item({ itemId: "1", name: "A", barcode: "ABC-123", sku: "S1" })];
  assert.deepEqual(resolveScanMatch(items, "ABC"), { kind: "none" });
  assert.deepEqual(resolveScanMatch(items, "123"), { kind: "none" });
  assert.deepEqual(resolveScanMatch(items, "missing"), { kind: "none" });
});

test("resolveScanMatch returns multiple when more than one exact match exists", () => {
  const items = [
    item({ itemId: "1", name: "A", barcode: "DUP" }),
    item({ itemId: "2", name: "B", sku: "DUP" }),
  ];
  assert.deepEqual(resolveScanMatch(items, "dup"), { kind: "multiple" });
});

test("resolveScanMatch ignores empty code", () => {
  const items = [item({ itemId: "1", name: "A", barcode: "ABC" })];
  assert.deepEqual(resolveScanMatch(items, "  "), { kind: "none" });
});

test("isCashierOnlyPosLanding redirects only for sole Cashier role with no waiting rental assignment", () => {
  // cashier-only, no waiting assignment
  assert.equal(isCashierOnlyPosLanding({ activeRoleNames: ["Cashier"], hasWaitingRentalAssignment: false }), true);
  // multi-role
  assert.equal(isCashierOnlyPosLanding({ activeRoleNames: ["Cashier", "Manager"], hasWaitingRentalAssignment: false }), false);
  // non-cashier staff with pos.view (role is not Cashier)
  assert.equal(isCashierOnlyPosLanding({ activeRoleNames: ["Server"], hasWaitingRentalAssignment: false }), false);
  // cashier-only but has waiting rental assignment
  assert.equal(isCashierOnlyPosLanding({ activeRoleNames: ["Cashier"], hasWaitingRentalAssignment: true }), false);
  // no roles
  assert.equal(isCashierOnlyPosLanding({ activeRoleNames: [], hasWaitingRentalAssignment: false }), false);
});

test("two quick scans of the same and of different items both reach the cart", () => {
  const a = item({ itemId: "a", name: "A", barcode: "111", priceMinor: "100" });
  const b = item({ itemId: "b", name: "B", barcode: "222", priceMinor: "200" });
  let cart = createEmptyCart();
  // two quick scans of the same item
  cart = cartReducer(cart, { type: "ADD_ITEM", item: a });
  cart = cartReducer(cart, { type: "ADD_ITEM", item: a });
  // scan of a different item
  cart = cartReducer(cart, { type: "ADD_ITEM", item: b });
  assert.equal(cart.lines.length, 2);
  assert.equal(cart.lines.find((l) => l.itemId === "a")?.quantity, "2");
  assert.equal(cart.lines.find((l) => l.itemId === "b")?.quantity, "1");
});
