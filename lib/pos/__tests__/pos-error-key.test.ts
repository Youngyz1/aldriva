import assert from "node:assert/strict";
import test from "node:test";

import { POS_ERROR_HINTS, POS_EXTRA_ERROR_KEYS } from "../errors.ts";
import { toPosErrorMessageKey } from "../error-key.ts";

test("toPosErrorMessageKey passes through known hint and extra keys", () => {
  for (const key of POS_ERROR_HINTS) {
    assert.equal(toPosErrorMessageKey(key), key);
  }
  for (const key of POS_EXTRA_ERROR_KEYS) {
    assert.equal(toPosErrorMessageKey(key), key);
  }
  assert.equal(toPosErrorMessageKey("pos_stock_short"), "pos_stock_short");
});

test("toPosErrorMessageKey falls back to generic_error for unknown/invalid values", () => {
  for (const value of ["", "unknown_key", null, undefined, 123, { key: "pos_forbidden" }]) {
    assert.equal(toPosErrorMessageKey(value), "generic_error");
  }
});
