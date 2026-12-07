import assert from "node:assert/strict";
import test from "node:test";

import { previewCart, type Cart, type SellSettings } from "../cart.ts";

function settings(overrides: Partial<SellSettings> = {}): SellSettings {
  return {
    currency: "USD",
    pricesIncludeTax: false,
    taxRateBps: 0,
    taxLabel: null,
    ...overrides,
  };
}

function cartWith(lines: Cart["lines"]): Cart {
  return { lines };
}

test("previewCart exclusive 750 bps with qty 1.5", () => {
  // unit=1000 minor, qty=1.5 (1500 thousandths)
  // gross = round(1000 * 1500 / 1000) = round(1500.0) = 1500
  // discount = 0, net = 1500
  // tax (exclusive) = round(1500 * 750 / 10000) = round(112.5) = 113 (half away from zero)
  // total = net + tax = 1613
  const result = previewCart(
    cartWith([
      {
        lineId: "l1",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "A",
        sku: null,
        unit: null,
        catalogPriceMinor: "1000",
        onHand: "10",
        quantity: "1.5",
      },
    ]),
    settings({ taxRateBps: 750, pricesIncludeTax: false }),
  );

  assert.deepEqual(result.issues, []);
  assert.equal(result.ok, true);
  assert.equal(result.lines.length, 1);
  assert.deepEqual(result.lines[0], {
    lineId: "l1",
    grossMinor: "1500",
    discountMinor: "0",
    netMinor: "1500",
    taxMinor: "113",
    totalMinor: "1613",
    stockWarning: null,
    adjustmentIssue: null,
  });
  // R2 sums: subtotal += gross (1500), discount += 0, tax += 113, total += line_total (1613)
  assert.equal(result.subtotalMinor, "1500");
  assert.equal(result.discountTotalMinor, "0");
  assert.equal(result.taxTotalMinor, "113");
  assert.equal(result.totalMinor, "1613");
});

test("previewCart inclusive 1800 bps with qty 3", () => {
  // unit=3333 minor, qty=3 (3000 thousandths)
  // gross = round(3333 * 3000 / 1000) = 9999
  // net = 9999
  // inclusive total = net = 9999
  // tax = net - round(net * 10000 / (10000 + 1800))
  //     = 9999 - round(99990000 / 11800)
  //     = 9999 - round(8473.7288...) = 9999 - 8474 = 1525
  // (11800*8473=99981400, remainder=8600, 8600*2=17200 >= 11800 => round up to 8474)
  const result = previewCart(
    cartWith([
      {
        lineId: "l2",
        itemId: "22222222-2222-4222-8222-222222222222",
        name: "B",
        sku: null,
        unit: null,
        catalogPriceMinor: "3333",
        onHand: "5",
        quantity: "3",
      },
    ]),
    settings({ taxRateBps: 1800, pricesIncludeTax: true }),
  );

  assert.equal(result.ok, true);
  assert.deepEqual(result.lines[0], {
    lineId: "l2",
    grossMinor: "9999",
    discountMinor: "0",
    netMinor: "9999",
    taxMinor: "1525",
    totalMinor: "9999",
    stockWarning: null,
    adjustmentIssue: null,
  });
  assert.equal(result.subtotalMinor, "9999");
  assert.equal(result.discountTotalMinor, "0");
  assert.equal(result.taxTotalMinor, "1525");
  assert.equal(result.totalMinor, "9999");
});

test("previewCart half-way rounding case (price 1050, qty 0.333, rate 0)", () => {
  // unit=1050, qty=0.333 (333 thousandths)
  // gross = round(1050 * 333 / 1000) = round(349650 / 1000) = round(349.65) = 350
  // (remainder 650, 650*2 = 1300 >= 1000 => half away from zero rounds to 350)
  // rate 0 exclusive: net=350, tax=0, total=350
  const result = previewCart(
    cartWith([
      {
        lineId: "l3",
        itemId: "33333333-3333-4333-8333-333333333333",
        name: "C",
        sku: null,
        unit: null,
        catalogPriceMinor: "1050",
        onHand: "10",
        quantity: "0.333",
      },
    ]),
    settings({ taxRateBps: 0, pricesIncludeTax: false }),
  );

  assert.equal(result.ok, true);
  assert.deepEqual(result.lines[0], {
    lineId: "l3",
    grossMinor: "350",
    discountMinor: "0",
    netMinor: "350",
    taxMinor: "0",
    totalMinor: "350",
    stockWarning: null,
    adjustmentIssue: null,
  });
  assert.equal(result.totalMinor, "350");
});

test("previewCart rate 0 exclusive simple", () => {
  // unit=2000, qty=2 => gross=4000, tax=0, total=4000
  const result = previewCart(
    cartWith([
      {
        lineId: "l4",
        itemId: "44444444-4444-4444-8444-444444444444",
        name: "D",
        sku: null,
        unit: null,
        catalogPriceMinor: "2000",
        onHand: "10",
        quantity: "2",
      },
    ]),
    settings({ taxRateBps: 0, pricesIncludeTax: false }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.subtotalMinor, "4000");
  assert.equal(result.taxTotalMinor, "0");
  assert.equal(result.totalMinor, "4000");
});

test("previewCart empty cart", () => {
  const result = previewCart(createEmptyCartLike(), settings());
  assert.equal(result.ok, false);
  assert.deepEqual(result.issues, ["empty"]);
  assert.deepEqual(result.lines, []);
  assert.equal(result.subtotalMinor, "0");
  assert.equal(result.discountTotalMinor, "0");
  assert.equal(result.taxTotalMinor, "0");
  assert.equal(result.totalMinor, "0");
});

test("previewCart invalid quantity is excluded and reported", () => {
  const result = previewCart(
    cartWith([
      {
        lineId: "l5",
        itemId: "55555555-5555-4555-8555-555555555555",
        name: "E",
        sku: null,
        unit: null,
        catalogPriceMinor: "1000",
        onHand: "10",
        quantity: "abc",
      },
    ]),
    settings(),
  );
  assert.equal(result.ok, false);
  assert.equal(result.issues.includes("invalid_quantity"), true);
  assert.deepEqual(result.lines, []);
  assert.equal(result.totalMinor, "0");
});

test("previewCart zero total produces zero_total issue", () => {
  // price 0, qty 1, rate 0 => gross 0, net 0, tax 0, total 0
  const result = previewCart(
    cartWith([
      {
        lineId: "l6",
        itemId: "66666666-6666-4666-8666-666666666666",
        name: "Free",
        sku: null,
        unit: null,
        catalogPriceMinor: "0",
        onHand: "10",
        quantity: "1",
      },
    ]),
    settings({ taxRateBps: 0, pricesIncludeTax: false }),
  );
  assert.equal(result.ok, false);
  assert.equal(result.issues.includes("zero_total"), true);
  assert.equal(result.lines.length, 1);
  assert.equal(result.totalMinor, "0");
});

test("previewCart reports stock warning when requested exceeds on hand", () => {
  // onHand 1, qty 2 => short
  const result = previewCart(
    cartWith([
      {
        lineId: "l7",
        itemId: "77777777-7777-4777-8777-777777777777",
        name: "Low stock",
        sku: null,
        unit: null,
        catalogPriceMinor: "500",
        onHand: "1",
        quantity: "2",
      },
    ]),
    settings(),
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines[0]?.stockWarning, { requested: "2", available: "1" });
  assert.equal(result.totalMinor, "1000");
});

function createEmptyCartLike(): Cart {
  return { lines: [] };
}

test("previewCart exclusive 750 bps with discount (2 x 24.99, discount 5.00)", () => {
  // unit=2499, qty=2 (2000 thousandths), discount=500, rate=750 bps exclusive
  // gross = round(2499 * 2000 / 1000) = 4998
  // net = 4998 - 500 = 4498
  // tax = round(4498 * 750 / 10000) = round(3373500/10000) = round(337.35) = 337
  // total = 4498 + 337 = 4835
  const result = previewCart(
    cartWith([
      {
        lineId: "ld1",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Item",
        sku: null,
        unit: null,
        catalogPriceMinor: "2499",
        onHand: "10",
        quantity: "2",
        discountText: "5.00",
      },
    ]),
    settings({ taxRateBps: 750, pricesIncludeTax: false }),
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.lines[0], {
    lineId: "ld1",
    grossMinor: "4998",
    discountMinor: "500",
    netMinor: "4498",
    taxMinor: "337",
    totalMinor: "4835",
    stockWarning: null,
    adjustmentIssue: null,
  });
  assert.equal(result.subtotalMinor, "4998");
  assert.equal(result.discountTotalMinor, "500");
  assert.equal(result.taxTotalMinor, "337");
  assert.equal(result.totalMinor, "4835");
});

test("previewCart inclusive 750 bps with discount (2 x 24.99, discount 5.00)", () => {
  // gross=4998, discount=500, net=4498
  // tax = net - round(net * 10000 / (10000 + 750)) = 4498 - round(44980000/10750) = 4498 - 4184 = 314
  // total = net = 4498
  const result = previewCart(
    cartWith([
      {
        lineId: "ld2",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Item",
        sku: null,
        unit: null,
        catalogPriceMinor: "2499",
        onHand: "10",
        quantity: "2",
        discountText: "5.00",
      },
    ]),
    settings({ taxRateBps: 750, pricesIncludeTax: true }),
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.lines[0], {
    lineId: "ld2",
    grossMinor: "4998",
    discountMinor: "500",
    netMinor: "4498",
    taxMinor: "314",
    totalMinor: "4498",
    stockWarning: null,
    adjustmentIssue: null,
  });
  assert.equal(result.subtotalMinor, "4998");
  assert.equal(result.discountTotalMinor, "500");
  assert.equal(result.taxTotalMinor, "314");
  assert.equal(result.totalMinor, "4498");
});

test("previewCart price override changes total", () => {
  const result = previewCart(
    cartWith([
      {
        lineId: "lp1",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Item",
        sku: null,
        unit: null,
        catalogPriceMinor: "1000",
        onHand: "10",
        quantity: "2",
        priceText: "12.00",
      },
    ]),
    settings({ taxRateBps: 0, pricesIncludeTax: false }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.lines[0]?.grossMinor, "2400");
  assert.equal(result.totalMinor, "2400");
});

test("previewCart discount larger than gross marks discount_too_large and excludes line from totals", () => {
  const result = previewCart(
    cartWith([
      {
        lineId: "ld3",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Item",
        sku: null,
        unit: null,
        catalogPriceMinor: "1000",
        onHand: "10",
        quantity: "1",
        discountText: "20.00",
      },
    ]),
    settings({ taxRateBps: 0, pricesIncludeTax: false }),
  );
  assert.equal(result.ok, false);
  assert.equal(result.issues.includes("discount_too_large"), true);
  assert.equal(result.lines[0]?.adjustmentIssue, "discount_too_large");
  assert.equal(result.totalMinor, "0");
});

test("previewCart invalid adjustment text marks invalid_adjustment and excludes line from totals", () => {
  const result = previewCart(
    cartWith([
      {
        lineId: "la1",
        itemId: "11111111-1111-4111-8111-111111111111",
        name: "Item",
        sku: null,
        unit: null,
        catalogPriceMinor: "1000",
        onHand: "10",
        quantity: "1",
        discountText: "abc",
      },
    ]),
    settings({ taxRateBps: 0, pricesIncludeTax: false }),
  );
  assert.equal(result.ok, false);
  assert.equal(result.issues.includes("invalid_adjustment"), true);
  assert.equal(result.lines[0]?.adjustmentIssue, "invalid_adjustment");
  assert.equal(result.totalMinor, "0");
});

test("previewCart custom line has no stock warning and previews normally", () => {
  const result = previewCart(
    cartWith([
      {
        lineId: "22222222-2222-4222-8222-222222222222",
        itemId: "22222222-2222-4222-8222-222222222222",
        name: "Delivery",
        sku: null,
        unit: null,
        catalogPriceMinor: "500",
        onHand: "0",
        quantity: "2",
        kind: "custom",
      },
    ]),
    settings({ taxRateBps: 0, pricesIncludeTax: false }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.lines[0]?.stockWarning, null);
  assert.equal(result.lines[0]?.grossMinor, "1000");
  assert.equal(result.lines[0]?.totalMinor, "1000");
  assert.equal(result.lines[0]?.adjustmentIssue, null);
});

test("preview vector V1 exclusive 750 bps: 2499 x 2, discount 5.00", () => {
  const result = previewCart(
    cartWith([{ lineId: "v1", itemId: "11111111-1111-4111-8111-111111111111", name: "A", sku: null, unit: null, catalogPriceMinor: "2499", onHand: "10", quantity: "2", discountText: "5" }]),
    settings({ taxRateBps: 750, pricesIncludeTax: false }),
  );
  assert.equal(result.subtotalMinor, "4998");
  assert.equal(result.discountTotalMinor, "500");
  assert.equal(result.taxTotalMinor, "337");
  assert.equal(result.totalMinor, "4835");
});

test("preview vector V2 inclusive 750 bps: 2499 x 2, discount 5.00", () => {
  const result = previewCart(
    cartWith([{ lineId: "v2", itemId: "11111111-1111-4111-8111-111111111111", name: "A", sku: null, unit: null, catalogPriceMinor: "2499", onHand: "10", quantity: "2", discountText: "5" }]),
    settings({ taxRateBps: 750, pricesIncludeTax: true }),
  );
  assert.equal(result.subtotalMinor, "4998");
  assert.equal(result.discountTotalMinor, "500");
  assert.equal(result.taxTotalMinor, "314");
  assert.equal(result.totalMinor, "4498");
});

test("preview vector V3 exclusive 500 bps: 110 x 1, discount 1.00", () => {
  const result = previewCart(
    cartWith([{ lineId: "v3", itemId: "11111111-1111-4111-8111-111111111111", name: "A", sku: null, unit: null, catalogPriceMinor: "110", onHand: "10", quantity: "1", discountText: "1" }]),
    settings({ taxRateBps: 500, pricesIncludeTax: false }),
  );
  assert.equal(result.subtotalMinor, "110");
  assert.equal(result.discountTotalMinor, "100");
  assert.equal(result.taxTotalMinor, "1");
  assert.equal(result.totalMinor, "11");
});

test("preview vector V4 inclusive 750 bps: 500 x 1, discount 5.00 gives zero total", () => {
  const result = previewCart(
    cartWith([{ lineId: "v4", itemId: "11111111-1111-4111-8111-111111111111", name: "A", sku: null, unit: null, catalogPriceMinor: "500", onHand: "10", quantity: "1", discountText: "5" }]),
    settings({ taxRateBps: 750, pricesIncludeTax: true }),
  );
  assert.equal(result.subtotalMinor, "500");
  assert.equal(result.discountTotalMinor, "500");
  assert.equal(result.taxTotalMinor, "0");
  assert.equal(result.totalMinor, "0");
  assert.equal(result.ok, false);
  assert.equal(result.issues.includes("zero_total"), true);
});

test("preview vector V5 exclusive 750 bps: 2499 x 1.5, discount 2.49", () => {
  const result = previewCart(
    cartWith([{ lineId: "v5", itemId: "11111111-1111-4111-8111-111111111111", name: "A", sku: null, unit: null, catalogPriceMinor: "2499", onHand: "10", quantity: "1.5", discountText: "2.49" }]),
    settings({ taxRateBps: 750, pricesIncludeTax: false }),
  );
  assert.equal(result.subtotalMinor, "3749");
  assert.equal(result.discountTotalMinor, "249");
  assert.equal(result.taxTotalMinor, "263");
  assert.equal(result.totalMinor, "3763");
});
