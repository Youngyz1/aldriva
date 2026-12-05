import assert from "node:assert/strict";
import test from "node:test";

import {
  addQuantityText,
  compareQuantityToStock,
  normalizeQuantityInput,
  stepQuantity,
} from "../cart-math.ts";

test("normalizeQuantityInput accepts comma and up to 3 decimals", () => {
  assert.deepEqual(normalizeQuantityInput("1,5"), { ok: true, value: "1.5" });
  assert.deepEqual(normalizeQuantityInput(" 2.500 "), { ok: true, value: "2.5" });
  assert.deepEqual(normalizeQuantityInput("0.125"), { ok: true, value: "0.125" });
  assert.deepEqual(normalizeQuantityInput("00012.340"), { ok: true, value: "12.34" });
});

test("normalizeQuantityInput rejects 4 decimals, zero, empty, junk, and 12 digits", () => {
  assert.deepEqual(normalizeQuantityInput("1.2345"), { ok: false });
  assert.deepEqual(normalizeQuantityInput("0"), { ok: false });
  assert.deepEqual(normalizeQuantityInput("0.000"), { ok: false });
  assert.deepEqual(normalizeQuantityInput(""), { ok: false });
  assert.deepEqual(normalizeQuantityInput("abc"), { ok: false });
  assert.deepEqual(normalizeQuantityInput("1e2"), { ok: false });
  assert.deepEqual(normalizeQuantityInput("123456789012"), { ok: false }); // 12 digits
});

test("normalizeQuantityInput accepts 11 digits whole part", () => {
  assert.deepEqual(normalizeQuantityInput("12345678901"), { ok: true, value: "12345678901" });
});

test("stepQuantity increments and decrements by one unit", () => {
  assert.equal(stepQuantity("1", 1), "2");
  assert.equal(stepQuantity("1.5", -1), "0.5");
});

test("stepQuantity does not go below or equal to zero", () => {
  assert.equal(stepQuantity("1", -1), "1");
  assert.equal(stepQuantity("0.5", -1), "0.5");
});

test("compareQuantityToStock compares requested vs on hand", () => {
  assert.equal(compareQuantityToStock("2", "5"), "ok");
  assert.equal(compareQuantityToStock("5", "5"), "ok");
  assert.equal(compareQuantityToStock("5.001", "5"), "short");
  assert.equal(compareQuantityToStock("1", "0"), "short");
});

test("compareQuantityToStock returns unknown for junk", () => {
  assert.equal(compareQuantityToStock("abc", "5"), "unknown");
  assert.equal(compareQuantityToStock("1", "nope"), "unknown");
  assert.equal(compareQuantityToStock("", "1"), "unknown");
});

test("addQuantityText adds normalized quantities", () => {
  assert.equal(addQuantityText("1", "1"), "2");
  assert.equal(addQuantityText("1.5", "0.250"), "1.75");
  assert.equal(addQuantityText("0.001", "0.002"), "0.003");
});
