import assert from "node:assert/strict";
import test from "node:test";

import {
  closeFingerprint,
  formatSignedMinor,
  normalizeCloseNote,
  parseCountedCash,
} from "../close-shift-input.ts";

test("parseCountedCash accepts valid counted cash", () => {
  assert.deepEqual(parseCountedCash("0", "USD"), { ok: true, minor: "0" });
  assert.deepEqual(parseCountedCash("150", "USD"), { ok: true, minor: "15000" });
  assert.deepEqual(parseCountedCash("150,50", "USD"), { ok: true, minor: "15050" });
});

test("parseCountedCash rejects empty, invalid, negative, and over-15-digit minor", () => {
  assert.deepEqual(parseCountedCash("", "USD"), { ok: false, reason: "empty" });
  assert.deepEqual(parseCountedCash("abc", "USD"), { ok: false, reason: "invalid" });
  assert.deepEqual(parseCountedCash("-5", "USD"), { ok: false, reason: "invalid" });
  // 16-digit minor: 10000000000000.00 USD => 1000000000000000 (16 digits)
  assert.deepEqual(parseCountedCash("10000000000000.00", "USD"), { ok: false, reason: "invalid" });
});

test("normalizeCloseNote trims and validates length", () => {
  assert.deepEqual(normalizeCloseNote(""), { ok: true, value: null });
  assert.deepEqual(normalizeCloseNote("  "), { ok: true, value: null });
  assert.deepEqual(normalizeCloseNote("ab"), { ok: false });
  assert.deepEqual(normalizeCloseNote("abc"), { ok: true, value: "abc" });
  const fiveHundred = "a".repeat(500);
  assert.deepEqual(normalizeCloseNote(fiveHundred), { ok: true, value: fiveHundred });
  assert.deepEqual(normalizeCloseNote("a".repeat(501)), { ok: false });
});

test("closeFingerprint is stable and changes with either input", () => {
  const a = closeFingerprint("15050", "note");
  const b = closeFingerprint("15050", "note");
  const c = closeFingerprint("15051", "note");
  const d = closeFingerprint("15050", null);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
});

test("formatSignedMinor formats negative, positive, zero, and rejects invalid (NGN)", () => {
  assert.equal(formatSignedMinor("-500", "NGN"), "-5.00 NGN");
  assert.equal(formatSignedMinor("500", "NGN"), "5.00 NGN");
  assert.equal(formatSignedMinor("0", "NGN"), "0.00 NGN");
  assert.equal(formatSignedMinor("x", "NGN"), null);
});
