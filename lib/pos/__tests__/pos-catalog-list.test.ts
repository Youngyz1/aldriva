import assert from "node:assert/strict";
import test from "node:test";

import { mergeCatalogPage } from "../catalog-list.ts";
import type { PosCatalogItem } from "../types.ts";

function item(id: string, name: string): PosCatalogItem {
  return {
    itemId: id,
    name,
    sku: null,
    barcode: null,
    unit: null,
    priceOk: true,
    priceMinor: "100",
    onHand: "1",
  };
}

test("mergeCatalogPage keeps existing order and appends new items", () => {
  const merged = mergeCatalogPage([item("a", "A"), item("b", "B")], [item("c", "C")]);
  assert.deepEqual(merged.map((x) => x.itemId), ["a", "b", "c"]);
});

test("mergeCatalogPage de-duplicates by itemId and keeps first occurrence", () => {
  const merged = mergeCatalogPage([item("a", "A1"), item("b", "B")], [item("a", "A2"), item("c", "C"), item("b", "B2")]);
  assert.deepEqual(merged.map((x) => x.itemId), ["a", "b", "c"]);
  assert.equal(merged[0]?.name, "A1");
});

test("mergeCatalogPage handles empty inputs", () => {
  assert.deepEqual(mergeCatalogPage([], []), []);
  const one = [item("a", "A")];
  assert.deepEqual(mergeCatalogPage(one, []), one);
  assert.deepEqual(mergeCatalogPage([], one), one);
});
