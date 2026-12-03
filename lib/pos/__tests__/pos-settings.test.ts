import assert from "node:assert/strict";
import test from "node:test";

import { percentStringToBps, bpsToPercentString, normalizePosCurrency } from "../settings.ts";

test("percentStringToBps converts exact decimal percent strings to basis points", () => {
  assert.equal(percentStringToBps("0"), 0);
  assert.equal(percentStringToBps("0.00"), 0);
  assert.equal(percentStringToBps("8"), 800);
  assert.equal(percentStringToBps("8.2"), 820);
  assert.equal(percentStringToBps("8.25"), 825);
  assert.equal(percentStringToBps("12.34"), 1234);
  assert.equal(percentStringToBps("100"), 10000);
  assert.equal(percentStringToBps("100.00"), 10000);
});

test("percentStringToBps rejects invalid or out-of-range values", () => {
  for (const bad of ["", "-1", "100.01", "101", "1.234", "1.", ".5", "abc", "1e2", "NaN", "Infinity"]) {
    assert.equal(percentStringToBps(bad), null, bad);
  }
});

test("bpsToPercentString formats basis points", () => {
  assert.equal(bpsToPercentString(0), "0");
  assert.equal(bpsToPercentString(800), "8");
  assert.equal(bpsToPercentString(825), "8.25");
  assert.equal(bpsToPercentString(820), "8.2");
  assert.equal(bpsToPercentString(10000), "100");
});

test("normalizePosCurrency accepts ISO codes present in money allow-list", () => {
  assert.equal(normalizePosCurrency("usd"), "USD");
  assert.equal(normalizePosCurrency(" XAF "), "XAF");
  assert.equal(normalizePosCurrency("ZZZ"), null);
  assert.equal(normalizePosCurrency("US"), null);
  assert.equal(normalizePosCurrency(""), null);
});
