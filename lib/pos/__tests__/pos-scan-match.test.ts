import assert from "node:assert/strict";
import test from "node:test";

import { resolveScanMatch, isCashierOnlyLanding } from "../scan-match.ts";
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

test("isCashierOnlyLanding is true only for POS access without roles view", () => {
  assert.equal(isCashierOnlyLanding({ canViewPos: true, canViewRoles: false }), true);
  assert.equal(isCashierOnlyLanding({ canViewPos: true, canViewRoles: true }), false);
  assert.equal(isCashierOnlyLanding({ canViewPos: false, canViewRoles: false }), false);
  assert.equal(isCashierOnlyLanding({ canViewPos: false, canViewRoles: true }), false);
});
