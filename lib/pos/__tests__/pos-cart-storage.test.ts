import assert from "node:assert/strict";
import test from "node:test";

import {
  cartStorageKey,
  parseCartRecord,
  serializeCartRecord,
  shouldPurgeRecord,
  MAX_STORED_CART_LINES,
} from "../cart-storage.ts";
import type { Cart } from "../cart.ts";

const now = 1_700_000_000_000;

function line(overrides: Record<string, unknown> = {}) {
  return {
    lineId: "11111111-1111-4111-8111-111111111111",
    itemId: "11111111-1111-4111-8111-111111111111",
    name: "Coffee",
    sku: "COF-1",
    unit: "cup",
    catalogPriceMinor: "1500",
    onHand: "10",
    quantity: "2",
    ...overrides,
  };
}

function cart(lines: any[] = [line()]): Cart {
  return { lines } as Cart;
}

test("cartStorageKey is deterministic", () => {
  assert.equal(
    cartStorageKey("biz", "reg", "shift"),
    "aldriva:pos:cart:v1:biz:reg:shift",
  );
});

test("serialize/parse round trip preserves cart, payment, attempt", () => {
  const raw = serializeCartRecord({
    savedAt: now,
    cart: cart(),
    payment: { method: "cash", tenderedText: "20.00" },
    attempt: { key: "1234567890123456", fingerprint: "{\"a\":1}" },
  });
  const parsed = parseCartRecord(raw, now + 1000);
  assert.ok(parsed);
  assert.equal(parsed.dropped, 0);
  assert.deepEqual(parsed.cart.lines, [line()]);
  assert.deepEqual(parsed.payment, { method: "cash", tenderedText: "20.00" });
  assert.deepEqual(parsed.attempt, { key: "1234567890123456", fingerprint: "{\"a\":1}" });
});

test("serializeCartRecord omits priceOverrideMinor and discountMinor", () => {
  const raw = serializeCartRecord({
    savedAt: now,
    cart: cart([line({ priceOverrideMinor: "1400", discountMinor: "100" })]),
    payment: null,
    attempt: null,
  });
  const parsed = JSON.parse(raw);
  assert.equal("priceOverrideMinor" in parsed.lines[0], false);
  assert.equal("discountMinor" in parsed.lines[0], false);
});

test("parseCartRecord returns null for null, corrupt JSON, wrong version, or expired", () => {
  assert.equal(parseCartRecord(null, now), null);
  assert.equal(parseCartRecord("{not json", now), null);
  assert.equal(parseCartRecord(JSON.stringify({ v: 2, savedAt: now, lines: [] }), now), null);

  const raw = serializeCartRecord({ savedAt: now, cart: cart(), payment: null, attempt: null });
  assert.equal(parseCartRecord(raw, now + 24 * 60 * 60 * 1000 + 1), null);
});

test("parseCartRecord drops invalid lines and counts them", () => {
  const raw = JSON.stringify({
    v: 1,
    savedAt: now,
    lines: [
      line(),
      line({ lineId: "bad-uuid" }),
      line({ itemId: "22222222-2222-4222-8222-222222222222", quantity: "-1" }),
      line({ itemId: "33333333-3333-4333-8333-333333333333", catalogPriceMinor: "12.3" }),
      line({ itemId: "44444444-4444-4444-8444-444444444444", onHand: "nope" }),
      "not-an-object",
    ],
    payment: null,
    attempt: null,
  });
  const parsed = parseCartRecord(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.cart.lines.length, 1);
  assert.equal(parsed.dropped, 5);
});

test("parseCartRecord caps at 100 lines and counts overflow as dropped", () => {
  const lines = [];
  for (let i = 0; i < MAX_STORED_CART_LINES + 5; i++) {
    const suffix = String(i).padStart(12, "0");
    lines.push(line({
      lineId: `00000000-0000-4000-8000-${suffix}`,
      itemId: `00000000-0000-4000-8000-${suffix}`,
      name: `Item ${i}`,
    }));
  }
  const raw = JSON.stringify({ v: 1, savedAt: now, lines, payment: null, attempt: null });
  const parsed = parseCartRecord(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.cart.lines.length, 100);
  assert.equal(parsed.dropped, 5);
});

test("shouldPurgeRecord detects corrupt, wrong version, expired", () => {
  const valid = serializeCartRecord({ savedAt: now, cart: cart(), payment: null, attempt: null });
  assert.equal(shouldPurgeRecord(valid, now), false);
  assert.equal(shouldPurgeRecord(null, now), false);
  assert.equal(shouldPurgeRecord("{broken", now), true);
  assert.equal(shouldPurgeRecord(JSON.stringify({ v: 99, savedAt: now, lines: [] }), now), true);
  assert.equal(shouldPurgeRecord(JSON.stringify({ v: 1, savedAt: now, lines: [] }), now + 24 * 60 * 60 * 1000 + 1), true);
});

test("parseCartRecord ignores invalid payment/attempt but keeps cart", () => {
  const raw = JSON.stringify({
    v: 1,
    savedAt: now,
    lines: [line()],
    payment: { method: "bitcoin", tenderedText: "1" },
    attempt: { key: "short", fingerprint: "x" },
  });
  const parsed = parseCartRecord(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.cart.lines.length, 1);
  assert.equal(parsed.payment, null);
  assert.equal(parsed.attempt, null);
});

test("parseCartRecord restores comma-decimal quantity as canonical dot form", () => {
  const raw = JSON.stringify({
    v: 1,
    savedAt: now,
    lines: [line({ quantity: "1,5" })],
    payment: null,
    attempt: null,
  });
  const parsed = parseCartRecord(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.dropped, 0);
  assert.equal(parsed.cart.lines[0]?.quantity, "1.5");
});

test("parseCartRecord canonicalizes decimal quantity", () => {
  const raw = JSON.stringify({
    v: 1,
    savedAt: now,
    lines: [line({ quantity: "2.50" })],
    payment: null,
    attempt: null,
  });
  const parsed = parseCartRecord(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.dropped, 0);
  assert.equal(parsed.cart.lines[0]?.quantity, "2.5");
});

test("parseCartRecord drops invalid quantity values and counts them", () => {
  const raw = JSON.stringify({
    v: 1,
    savedAt: now,
    lines: [
      line({ lineId: "11111111-1111-4111-8111-111111111111", itemId: "11111111-1111-4111-8111-111111111111", quantity: "" }),
      line({ lineId: "22222222-2222-4222-8222-222222222222", itemId: "22222222-2222-4222-8222-222222222222", quantity: "abc" }),
      line({ lineId: "33333333-3333-4333-8333-333333333333", itemId: "33333333-3333-4333-8333-333333333333", quantity: "0" }),
    ],
    payment: null,
    attempt: null,
  });
  const parsed = parseCartRecord(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.cart.lines.length, 0);
  assert.equal(parsed.dropped, 3);
});

test("parseCartRecord drops quantity longer than 20 characters", () => {
  const raw = JSON.stringify({
    v: 1,
    savedAt: now,
    lines: [line({ quantity: "123456789012345678901" })],
    payment: null,
    attempt: null,
  });
  const parsed = parseCartRecord(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.cart.lines.length, 0);
  assert.equal(parsed.dropped, 1);
});

test("serialize/parse round trip preserves kind, discountText, priceText and custom line", () => {
  const raw = serializeCartRecord({
    savedAt: now,
    cart: cart([
      line({
        lineId: "22222222-2222-4222-8222-222222222222",
        itemId: "22222222-2222-4222-8222-222222222222",
        kind: "custom",
        name: "Delivery",
        sku: null,
        unit: null,
        catalogPriceMinor: "500",
        onHand: "0",
        quantity: "1",
        discountText: "1.00",
        priceText: "6.00",
      }),
    ]),
    payment: null,
    attempt: null,
  });
  const parsed = parseCartRecord(raw, now + 1);
  assert.ok(parsed);
  assert.equal(parsed.dropped, 0);
  assert.deepEqual(parsed.cart.lines[0], {
    lineId: "22222222-2222-4222-8222-222222222222",
    itemId: "22222222-2222-4222-8222-222222222222",
    name: "Delivery",
    sku: null,
    unit: null,
    catalogPriceMinor: "500",
    onHand: "0",
    quantity: "1",
    kind: "custom",
    discountText: "1.00",
    priceText: "6.00",
  });
});

test("parseCartRecord keeps old records without kind/discountText/priceText", () => {
  const raw = JSON.stringify({
    v: 1,
    savedAt: now,
    lines: [line()],
    payment: null,
    attempt: null,
  });
  const parsed = parseCartRecord(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.dropped, 0);
  assert.equal(parsed.cart.lines[0]?.kind, undefined);
  assert.equal(parsed.cart.lines[0]?.discountText, undefined);
  assert.equal(parsed.cart.lines[0]?.priceText, undefined);
});

test("parseCartRecord drops custom line when itemId != lineId or onHand != 0", () => {
  const raw = JSON.stringify({
    v: 1,
    savedAt: now,
    lines: [
      line({
        lineId: "22222222-2222-4222-8222-222222222222",
        itemId: "33333333-3333-4333-8333-333333333333",
        kind: "custom",
        onHand: "0",
      }),
      line({
        lineId: "44444444-4444-4444-8444-444444444444",
        itemId: "44444444-4444-4444-8444-444444444444",
        kind: "custom",
        onHand: "1",
      }),
    ],
    payment: null,
    attempt: null,
  });
  const parsed = parseCartRecord(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.cart.lines.length, 0);
  assert.equal(parsed.dropped, 2);
});

test("serializeCartRecord caps discountText/priceText to 30 chars", () => {
  const raw = serializeCartRecord({
    savedAt: now,
    cart: cart([line({ discountText: "12345678901234567890123456789012345", priceText: "abcdefghijklmnopqrstuvwxyz1234567890" })]),
    payment: null,
    attempt: null,
  });
  const parsed = JSON.parse(raw);
  assert.equal(parsed.lines[0].discountText.length, 30);
  assert.equal(parsed.lines[0].priceText.length, 30);
});
