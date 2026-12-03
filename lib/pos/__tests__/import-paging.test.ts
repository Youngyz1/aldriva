import assert from "node:assert/strict";
import test from "node:test";

import { pageRanges } from "../import-paging.ts";

test("pageRanges returns empty for zero total", () => {
  assert.deepEqual(pageRanges(0, 1000), []);
});

test("pageRanges returns correct ranges", () => {
  assert.deepEqual(pageRanges(1, 1000), [{ from: 0, to: 0 }]);
  assert.deepEqual(pageRanges(1000, 1000), [{ from: 0, to: 999 }]);
  assert.deepEqual(pageRanges(1001, 1000), [{ from: 0, to: 999 }, { from: 1000, to: 1000 }]);
  assert.deepEqual(pageRanges(2500, 1000), [{ from: 0, to: 999 }, { from: 1000, to: 1999 }, { from: 2000, to: 2499 }]);
});

test("pageRanges rejects invalid inputs", () => {
  assert.throws(() => pageRanges(-1, 1000));
  assert.throws(() => pageRanges(1, 0));
});
