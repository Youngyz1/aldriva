import assert from "node:assert/strict";
import test from "node:test";

import { fingerprintSale, resolveAttemptKey } from "../sale-attempt.ts";
import type { PosSaleLineInput, PosSalePaymentInput } from "../types.ts";

const lines: PosSaleLineInput[] = [
  { itemId: "11111111-1111-4111-8111-111111111111", quantity: "2" },
];
const cash: PosSalePaymentInput = { method: "cash", tenderedMinor: "5000" };

test("fingerprintSale is deterministic for same input", () => {
  const a = fingerprintSale(lines, cash);
  const b = fingerprintSale([{ itemId: "11111111-1111-4111-8111-111111111111", quantity: "2" }], { method: "cash", tenderedMinor: "5000" });
  assert.equal(a, b);
});

test("resolveAttemptKey reuses key for same fingerprint and makes new key for different fingerprint", () => {
  let seq = 0;
  const makeKey = () => `attempt-key-0000-${++seq}`;
  const fp = fingerprintSale(lines, cash);

  const first = resolveAttemptKey(null, fp, makeKey);
  assert.deepEqual(first, { key: "attempt-key-0000-1", fingerprint: fp, reused: false });

  const same = resolveAttemptKey({ key: first.key, fingerprint: first.fingerprint }, fp, makeKey);
  assert.deepEqual(same, { key: "attempt-key-0000-1", fingerprint: fp, reused: true });

  const changedQty = resolveAttemptKey(same, fingerprintSale([{ itemId: "11111111-1111-4111-8111-111111111111", quantity: "3" }], cash), makeKey);
  assert.equal(changedQty.reused, false);
  assert.equal(changedQty.key, "attempt-key-0000-2");

  const changedMethod = resolveAttemptKey(changedQty, fingerprintSale(lines, { method: "card_external" }), makeKey);
  assert.equal(changedMethod.reused, false);
  assert.equal(changedMethod.key, "attempt-key-0000-3");

  const changedTendered = resolveAttemptKey(changedMethod, fingerprintSale(lines, { method: "cash", tenderedMinor: "6000" }), makeKey);
  assert.equal(changedTendered.reused, false);
  assert.equal(changedTendered.key, "attempt-key-0000-4");
});

test("resolveAttemptKey ignores invalid stored key", () => {
  const fp = fingerprintSale(lines, cash);
  const next = resolveAttemptKey({ key: "short", fingerprint: fp }, fp, () => "new-key-123456");
  assert.equal(next.reused, false);
  assert.equal(next.key, "new-key-123456");
});
