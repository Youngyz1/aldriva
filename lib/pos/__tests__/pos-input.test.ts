import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSaleLines,
  buildSalePayment,
  clampLimit,
  clampOffset,
  cleanQuery,
  isUuid,
  validateIdempotencyKey,
  validateMinorText,
  validateQuantityText,
} from "../input.ts";

test("isUuid validates UUID shape", () => {
  assert.equal(isUuid("11111111-1111-4111-8111-111111111111"), true); // v4
  assert.equal(isUuid("018f3b5c-7a2e-7c4d-9a1b-2f3e4d5c6b7a"), true); // v7-style
  assert.equal(isUuid(""), false);
  assert.equal(isUuid("not-a-uuid"), false);
  assert.equal(isUuid(" 11111111-1111-4111-8111-111111111111"), false); // leading space
  assert.equal(isUuid("11111111-1111-4111-8111-11111111111"), false); // 35-char
  assert.equal(isUuid(null), false); // non-string
});

test("validateIdempotencyKey enforces length and no whitespace", () => {
  assert.equal(validateIdempotencyKey("123456789012345"), null); // 15
  assert.equal(validateIdempotencyKey("1234567890123456"), "1234567890123456"); // 16
  assert.equal(validateIdempotencyKey("a".repeat(200)), "a".repeat(200));
  assert.equal(validateIdempotencyKey("a".repeat(201)), null);
  assert.equal(validateIdempotencyKey("has space 1234567"), null);
  assert.equal(validateIdempotencyKey("has\nnewline123456"), null);
});

test("validateMinorText accepts non-negative integer text only", () => {
  assert.equal(validateMinorText("0"), "0");
  assert.equal(validateMinorText("123"), "123");
  assert.equal(validateMinorText("00012"), "00012");
  assert.equal(validateMinorText("-1"), null);
  assert.equal(validateMinorText("1.0"), null);
  assert.equal(validateMinorText("abc"), null);
  assert.equal(validateMinorText(""), null);
});

test("validateQuantityText accepts positive decimal text up to 3 decimals", () => {
  assert.equal(validateQuantityText("1"), "1");
  assert.equal(validateQuantityText("1.5"), "1.5");
  assert.equal(validateQuantityText("0.125"), "0.125");
  assert.equal(validateQuantityText("0001.500"), "0001.500");

  assert.equal(validateQuantityText("0"), null);
  assert.equal(validateQuantityText("0.000"), null);
  assert.equal(validateQuantityText("-1"), null);
  assert.equal(validateQuantityText("1.2345"), null);
  assert.equal(validateQuantityText("abc"), null);
});

test("buildSaleLines validates item/custom lines and keeps money/qty as text", () => {
  const ok = buildSaleLines([
    { itemId: "11111111-1111-4111-8111-111111111111", quantity: "2", unitPriceMinor: "100", discountMinor: "0" },
    { kind: "custom", name: "  Service  ", quantity: "1.5", unitPriceMinor: "250" },
  ]);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.value[0], {
      item_id: "11111111-1111-4111-8111-111111111111",
      quantity: "2",
      unit_price_minor: "100",
      discount_minor: "0",
    });
    assert.deepEqual(ok.value[1], {
      kind: "custom",
      name: "Service",
      quantity: "1.5",
      unit_price_minor: "250",
    });
  }

  assert.deepEqual(buildSaleLines([]), { ok: false });
  const tooMany = Array.from({ length: 201 }, () => ({ itemId: "11111111-1111-4111-8111-111111111111", quantity: "1" }));
  assert.deepEqual(buildSaleLines(tooMany as any), { ok: false });
  assert.deepEqual(buildSaleLines([{ itemId: "bad", quantity: "1" }] as any), { ok: false });
  assert.deepEqual(buildSaleLines([{ kind: "custom", name: "", quantity: "1", unitPriceMinor: "100" }] as any), { ok: false });
});

test("buildSalePayment validates methods and omits tendered for card_external", () => {
  assert.deepEqual(buildSalePayment({ method: "cash", tenderedMinor: "500" }), { ok: true, value: { method: "cash", tendered_minor: "500" } });
  assert.deepEqual(buildSalePayment({ method: "cash", tenderedMinor: "" } as any), { ok: false });
  const card = buildSalePayment({ method: "card_external" });
  assert.deepEqual(card, { ok: true, value: { method: "card_external" } });
  if (card.ok) assert.equal("tendered_minor" in card.value, false);
});

test("clamps and cleanQuery", () => {
  assert.equal(clampLimit(undefined, 1, 50, 50), 50);
  assert.equal(clampLimit(0, 1, 50, 50), 1);
  assert.equal(clampLimit(999, 1, 100, 50), 100);
  assert.equal(clampOffset(-1, 0, 100000), 0);
  assert.equal(clampOffset(5.9, 0, 100000), 5);
  assert.equal(cleanQuery("  coffee  "), "coffee");
  assert.equal(cleanQuery("   "), null);
  assert.equal(cleanQuery(null), null);
  assert.equal(cleanQuery("x".repeat(120))?.length, 100);
});

