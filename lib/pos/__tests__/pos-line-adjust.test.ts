import assert from "node:assert/strict";
import test from "node:test";

import { parseAdjustmentText } from "../line-adjust.ts";

test("parseAdjustmentText treats empty/whitespace as cleared (null)", () => {
  assert.deepEqual(parseAdjustmentText("", "USD", 12), { ok: true, minor: null });
  assert.deepEqual(parseAdjustmentText("   ", "USD", 12), { ok: true, minor: null });
});

test("parseAdjustmentText parses valid amounts", () => {
  assert.deepEqual(parseAdjustmentText("5", "USD", 12), { ok: true, minor: "500" });
  assert.deepEqual(parseAdjustmentText("5,25", "USD", 12), { ok: true, minor: "525" });
  assert.deepEqual(parseAdjustmentText("5.25", "USD", 12), { ok: true, minor: "525" });
  assert.deepEqual(parseAdjustmentText("0", "USD", 12), { ok: true, minor: "0" });
});

test("parseAdjustmentText rejects invalid text", () => {
  assert.deepEqual(parseAdjustmentText("abc", "USD", 12), { ok: false });
  assert.deepEqual(parseAdjustmentText("-1", "USD", 12), { ok: false });
});

test("parseAdjustmentText rejects too many decimals for currency", () => {
  // NGN has exponent 2
  assert.deepEqual(parseAdjustmentText("5.255", "NGN", 12), { ok: false });
});

test("parseAdjustmentText rejects minor over digit limit", () => {
  // 10000000000.00 USD => 1000000000000 (13 digits) > 12
  assert.deepEqual(parseAdjustmentText("10000000000.00", "USD", 12), { ok: false });
  // exactly 12 digits is ok: 9999999999.99 USD => 999999999999 (12 digits)
  assert.deepEqual(parseAdjustmentText("9999999999.99", "USD", 12), { ok: true, minor: "999999999999" });
});
