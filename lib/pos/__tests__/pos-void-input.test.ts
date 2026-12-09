import assert from "node:assert/strict";
import test from "node:test";

import { normalizeVoidReason } from "../void-input.ts";

test("normalizeVoidReason accepts 3 chars after trim", () => {
  assert.equal(normalizeVoidReason(" abc "), "abc");
  assert.equal(normalizeVoidReason("abc"), "abc");
});

test("normalizeVoidReason rejects 2 chars", () => {
  assert.equal(normalizeVoidReason("ab"), null);
  assert.equal(normalizeVoidReason("  a "), null);
});

test("normalizeVoidReason rejects 501 chars", () => {
  assert.equal(normalizeVoidReason("a".repeat(501)), null);
});

test("normalizeVoidReason trims", () => {
  assert.equal(normalizeVoidReason("  hello  "), "hello");
});

test("normalizeVoidReason rejects whitespace-only", () => {
  assert.equal(normalizeVoidReason("   "), null);
  assert.equal(normalizeVoidReason("\n\t"), null);
});
