import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPaymentInput,
  canSubmitPayment,
  exactTenderText,
  parseTendered,
  previewCashChange,
} from "../payment.ts";

test("parseTendered accepts comma and dot decimals and rejects invalid input", () => {
  assert.deepEqual(parseTendered("40.30", "NGN"), { ok: true, minor: "4030" });
  assert.deepEqual(parseTendered("40,30", "NGN"), { ok: true, minor: "4030" });
  assert.deepEqual(parseTendered("", "NGN"), { ok: false, reason: "empty" });
  assert.deepEqual(parseTendered("abc", "NGN"), { ok: false, reason: "invalid" });
  assert.deepEqual(parseTendered("40.301", "NGN"), { ok: false, reason: "too_many_decimals" });
});

test("previewCashChange computes change for NGN total 4030", () => {
  assert.deepEqual(previewCashChange("4030", "50", "NGN"), {
    ok: true,
    tenderedMinor: "5000",
    changeMinor: "970",
  });
  assert.deepEqual(previewCashChange("4030", "40.30", "NGN"), {
    ok: true,
    tenderedMinor: "4030",
    changeMinor: "0",
  });
  assert.deepEqual(previewCashChange("4030", "40,30", "NGN"), {
    ok: true,
    tenderedMinor: "4030",
    changeMinor: "0",
  });
  assert.deepEqual(previewCashChange("4030", "40.2", "NGN"), { ok: false, reason: "short" });
  assert.deepEqual(previewCashChange("4030", "", "NGN"), { ok: false, reason: "empty" });
  assert.deepEqual(previewCashChange("4030", "abc", "NGN"), { ok: false, reason: "invalid" });
  assert.deepEqual(previewCashChange("4030", "40.301", "NGN"), { ok: false, reason: "too_many_decimals" });
});

test("exactTenderText returns decimal string for currency exponent", () => {
  assert.equal(exactTenderText("4030", "NGN"), "40.30");
  assert.equal(exactTenderText("500", "XOF"), "500");
  assert.equal(exactTenderText("bad", "NGN"), null);
});

test("canSubmitPayment enforces cash/card rules and blocks zero total", () => {
  const base = { previewOk: true, tenderedText: "50", totalMinor: "4030", currency: "NGN" as const };
  assert.equal(canSubmitPayment({ ...base, method: "cash" }), true);
  assert.equal(canSubmitPayment({ ...base, method: "cash", tenderedText: "40.2" }), false);
  assert.equal(canSubmitPayment({ ...base, method: "card_external", tenderedText: "" }), true);
  assert.equal(canSubmitPayment({ ...base, method: "card_external", previewOk: false }), false);
  assert.equal(canSubmitPayment({ ...base, method: "cash", totalMinor: "0" }), false);
  assert.equal(canSubmitPayment({ ...base, method: "card_external", totalMinor: "0" }), false);
});

test("buildPaymentInput builds cash/card payloads", () => {
  assert.deepEqual(buildPaymentInput("cash", "40,30", "NGN"), { method: "cash", tenderedMinor: "4030" });
  assert.deepEqual(buildPaymentInput("card_external", "", "NGN"), { method: "card_external" });
  assert.equal(buildPaymentInput("cash", "abc", "NGN"), null);
});

test("previewCashChange respects zero-decimal currency (XOF)", () => {
  assert.deepEqual(previewCashChange("500", "600", "XOF"), {
    ok: true,
    tenderedMinor: "600",
    changeMinor: "100",
  });
  assert.deepEqual(previewCashChange("500", "499", "XOF"), { ok: false, reason: "short" });
  assert.deepEqual(previewCashChange("500", "500.1", "XOF"), { ok: false, reason: "too_many_decimals" });
});
