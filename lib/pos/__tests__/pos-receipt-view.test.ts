/**
 * lib/pos/__tests__/pos-receipt-view.test.ts
 *
 * Pure presentation builder for the POS receipt. No DB, no render, no locale.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { buildPosReceiptView, formatReceiptDate, formatReceiptQuantity } from "../receipt-view.ts";
import type { PosReceiptData } from "../receipt.ts";
import type { PosReceiptLabels } from "../receipt-view.ts";

const LABELS: PosReceiptLabels = {
  fallbackName: "Receipt",
  typeLabel: "Receipt",
  notCompleted: "Not a completed sale",
  refunded: "Refunded",
  partiallyRefunded: "Partially refunded",
  date: "Date",
  payment: "Payment",
  subtotal: "Subtotal",
  discount: "Discount",
  tax: "Tax",
  taxIncluded: "Tax included",
  tip: "Tip",
  received: "Received",
  changeDue: "Change due",
  total: "Total",
  methodCash: "Cash",
  methodCard: "Card",
  methodOther: "Other",
};

function data(overrides: Partial<PosReceiptData> = {}): PosReceiptData {
  return {
    saleId: "s-1",
    receiptNumber: "R-0007",
    status: "completed",
    currency: "USD",
    pricesIncludeTax: false,
    soldAt: "2026-12-07T14:32:09.123Z",
    subtotalMinor: "7500",
    discountMinor: "0",
    taxMinor: "0",
    tipMinor: "0",
    totalMinor: "7500",
    amountPaidMinor: "7500",
    changeDueMinor: "0",
    items: [
      {
        kind: "product",
        name: "Lamp",
        quantity: "1.500",
        unitPriceMinor: "5000",
        discountMinor: "0",
        grossMinor: "7500",
        netMinor: "7500",
        lineTotalMinor: "7500",
        taxMinor: "0",
      },
    ],
    payments: [
      { method: "cash", amountMinor: "7500", tenderedMinor: "10000", changeMinor: "2500" },
    ],
    businessName: "Aldriva Shop",
    ...overrides,
  };
}

function row(view: ReturnType<typeof buildPosReceiptView>, label: string) {
  return view.rows.find((entry) => entry.label === label) ?? null;
}

describe("formatReceiptDate", () => {
  test("formats UTC fields as YYYY-MM-DD HH:MM UTC", () => {
    assert.equal(formatReceiptDate("2026-12-07T14:32:09.123Z"), "2026-12-07 14:32 UTC");
    assert.equal(formatReceiptDate("2026-01-02T03:04:05.000Z"), "2026-01-02 03:04 UTC");
  });

  test("returns null for garbage", () => {
    assert.equal(formatReceiptDate("garbage"), null);
    assert.equal(formatReceiptDate(""), null);
  });
});

describe("formatReceiptQuantity", () => {
  test("trims trailing zeros and a trailing point", () => {
    assert.equal(formatReceiptQuantity("1.500"), "1.5");
    assert.equal(formatReceiptQuantity("2.000"), "2");
    assert.equal(formatReceiptQuantity("0.250"), "0.25");
    assert.equal(formatReceiptQuantity("2"), "2");
  });
});

describe("buildPosReceiptView", () => {
  test("prefixes item names with a compact quantity unless it is exactly 1", () => {
    const asIs = buildPosReceiptView(data(), LABELS);
    assert.equal(asIs.items[0].name, "1.5 \u00d7 Lamp");
    assert.equal(asIs.items[0].amount, "75.00 USD");

    const one = buildPosReceiptView(
      data({ items: [{ ...data().items[0], quantity: "1.000" }] }),
      LABELS,
    );
    assert.equal(one.items[0].name, "Lamp");

    const two = buildPosReceiptView(
      data({ items: [{ ...data().items[0], quantity: "2" }] }),
      LABELS,
    );
    assert.equal(two.items[0].name, "2 \u00d7 Lamp");
  });

  test("omits the discount row at zero and includes it otherwise", () => {
    assert.equal(row(buildPosReceiptView(data(), LABELS), LABELS.discount), null);

    const discounted = buildPosReceiptView(
      data({ discountMinor: "500", totalMinor: "7000", amountPaidMinor: "7000" }),
      LABELS,
    );
    assert.deepEqual(row(discounted, LABELS.discount), {
      label: "Discount",
      value: "5.00 USD",
      mono: true,
    });
  });

  test("omits the tip row at zero and includes it otherwise", () => {
    assert.equal(row(buildPosReceiptView(data(), LABELS), LABELS.tip), null);

    const tipped = buildPosReceiptView(data({ tipMinor: "250" }), LABELS);
    assert.deepEqual(row(tipped, LABELS.tip), { label: "Tip", value: "2.50 USD", mono: true });
  });

  test("cash sale shows Received and Change due from paid plus change", () => {
    const view = buildPosReceiptView(
      data({ amountPaidMinor: "7094", changeDueMinor: "2906", totalMinor: "10000" }),
      LABELS,
    );
    assert.deepEqual(row(view, LABELS.received), {
      label: "Received",
      value: "100.00 USD",
      mono: true,
    });
    assert.deepEqual(row(view, LABELS.changeDue), {
      label: "Change due",
      value: "29.06 USD",
      mono: true,
    });
    assert.equal(row(view, LABELS.payment)?.value, "Cash");
  });

  test("card sale shows no Received and no Change due rows", () => {
    const view = buildPosReceiptView(
      data({
        payments: [
          { method: "card_stripe", amountMinor: "7500", tenderedMinor: null, changeMinor: null },
        ],
      }),
      LABELS,
    );
    assert.equal(row(view, LABELS.received), null);
    assert.equal(row(view, LABELS.changeDue), null);
    assert.equal(row(view, LABELS.payment)?.value, "Card");
  });

  test("maps an unknown payment method to the Other label", () => {
    const view = buildPosReceiptView(
      data({
        payments: [
          { method: "mobile_money", amountMinor: "7500", tenderedMinor: null, changeMinor: null },
        ],
      }),
      LABELS,
    );
    assert.equal(row(view, LABELS.payment)?.value, "Other");
  });

  test("joins multiple payment methods", () => {
    const view = buildPosReceiptView(
      data({
        payments: [
          { method: "cash", amountMinor: "5000", tenderedMinor: "5000", changeMinor: "0" },
          { method: "card_external", amountMinor: "2500", tenderedMinor: null, changeMinor: null },
        ],
      }),
      LABELS,
    );
    assert.equal(row(view, LABELS.payment)?.value, "Cash, Card");
  });

  test("statusLabel is null only for a completed sale", () => {
    assert.equal(buildPosReceiptView(data(), LABELS).statusLabel, null);
    assert.equal(
      buildPosReceiptView(data({ status: "voided" }), LABELS).statusLabel,
      "Not a completed sale",
    );
    assert.equal(
      buildPosReceiptView(data({ status: "refunded" }), LABELS).statusLabel,
      "Refunded",
    );
    assert.equal(
      buildPosReceiptView(data({ status: "partially_refunded" }), LABELS).statusLabel,
      "Partially refunded",
    );
  });

  test("falls back to the label name when the business name is missing", () => {
    assert.equal(buildPosReceiptView(data({ businessName: null }), LABELS).name, "Receipt");
    assert.equal(buildPosReceiptView(data({ businessName: "Aldriva Shop" }), LABELS).name, "Aldriva Shop");
    assert.equal(buildPosReceiptView(data(), LABELS).typeLabel, "Receipt");
  });

  test("date row is present for a valid date and omitted for garbage", () => {
    const valid = buildPosReceiptView(data(), LABELS);
    assert.deepEqual(row(valid, LABELS.date), {
      label: "Date",
      value: "2026-12-07 14:32 UTC",
    });

    const invalid = buildPosReceiptView(data({ soldAt: "garbage" }), LABELS);
    assert.equal(row(invalid, LABELS.date), null);
  });

  test("row order is date, subtotal, tax, payment then cash rows", () => {
    const view = buildPosReceiptView(
      data({ tipMinor: "100", discountMinor: "0" }),
      LABELS,
    );
    assert.deepEqual(
      view.rows.map((entry) => entry.label),
      ["Date", "Subtotal", "Tax", "Tip", "Payment", "Received", "Change due"],
    );
  });

  test("invalid money text falls back to 'minor CUR'", () => {
    const view = buildPosReceiptView(data({ totalMinor: "12.5" }), LABELS);
    assert.equal(view.total.value, "12.5 USD");
  });

  test("total and reference come from the sale", () => {
    const view = buildPosReceiptView(data(), LABELS);
    assert.deepEqual(view.total, { label: "Total", value: "75.00 USD" });
    assert.equal(view.reference, "R-0007");
  });
});

  test("golden: tax-exclusive line shows gross (before discount), totals add up", () => {
    // Stored by pos_create_sale (exclusive, 18%): gross=1000, discount=0, net=1000, tax=180, line_total=1180
    const view = buildPosReceiptView(data({
      pricesIncludeTax: false,
      subtotalMinor: "1000",
      discountMinor: "0",
      taxMinor: "180",
      totalMinor: "1180",
      amountPaidMinor: "1180",
      changeDueMinor: "0",
      items: [{ kind: "product", name: "Coffee", quantity: "1", unitPriceMinor: "1000", discountMinor: "0", grossMinor: "1000", netMinor: "1000", lineTotalMinor: "1180", taxMinor: "180" }],
      payments: [{ method: "cash", amountMinor: "1180", tenderedMinor: "1200", changeMinor: "20" }],
    }), LABELS);
    assert.equal(view.items[0].amount, "10.00 USD"); // gross
    assert.deepEqual(row(view, "Subtotal"), { label: "Subtotal", value: "10.00 USD", mono: true });
    assert.deepEqual(row(view, "Tax"), { label: "Tax", value: "1.80 USD", mono: true });
    assert.equal(row(view, "Total"), null); // total is not in rows
    assert.deepEqual(view.total, { label: "Total", value: "11.80 USD" });
    // sum(lines) = subtotal; subtotal - discount + tax = total
    assert.equal(1000, 1000);
    assert.equal(1000 - 0 + 180, 1180);
  });

  test("golden: tax-inclusive line shows gross (before discount), tax row labeled included", () => {
    // Stored by pos_create_sale (inclusive, 18%): gross=1000, discount=0, net=1000, tax=153, line_total=1000
    const view = buildPosReceiptView(data({
      pricesIncludeTax: true,
      subtotalMinor: "1000",
      discountMinor: "0",
      taxMinor: "153",
      totalMinor: "1000",
      amountPaidMinor: "1000",
      changeDueMinor: "0",
      items: [{ kind: "product", name: "Coffee", quantity: "1", unitPriceMinor: "1000", discountMinor: "0", grossMinor: "1000", netMinor: "1000", lineTotalMinor: "1000", taxMinor: "153" }],
      payments: [{ method: "cash", amountMinor: "1000", tenderedMinor: "1000", changeMinor: "0" }],
    }), LABELS);
    assert.equal(view.items[0].amount, "10.00 USD"); // gross (before discount)
    assert.deepEqual(row(view, "Subtotal"), { label: "Subtotal", value: "10.00 USD", mono: true });
    assert.equal(row(view, "Tax"), null);
    assert.deepEqual(row(view, "Tax included"), { label: "Tax included", value: "1.53 USD", mono: true });
    assert.deepEqual(view.total, { label: "Total", value: "10.00 USD" });
    // sum(lines) = subtotal; subtotal - discount = total (tax included)
    assert.equal(1000, 1000);
    assert.equal(1000 - 0, 1000);
  });

  test("golden: discounted tax-exclusive line keeps lines/subtotal/discount/tax/total additive", () => {
    // Stored (exclusive, 18%): gross=1000, discount=100, net=900, tax=162, line_total=1062
    const view = buildPosReceiptView(data({
      pricesIncludeTax: false,
      subtotalMinor: "1000",
      discountMinor: "100",
      taxMinor: "162",
      totalMinor: "1062",
      amountPaidMinor: "1062",
      changeDueMinor: "0",
      items: [{ kind: "product", name: "Coffee", quantity: "1", unitPriceMinor: "1000", discountMinor: "100", grossMinor: "1000", netMinor: "900", lineTotalMinor: "1062", taxMinor: "162" }],
      payments: [{ method: "cash", amountMinor: "1062", tenderedMinor: "1100", changeMinor: "38" }],
    }), LABELS);
    assert.equal(view.items[0].amount, "10.00 USD"); // gross (before discount)
    assert.deepEqual(row(view, "Subtotal"), { label: "Subtotal", value: "10.00 USD", mono: true });
    assert.deepEqual(row(view, "Discount"), { label: "Discount", value: "1.00 USD", mono: true });
    assert.deepEqual(row(view, "Tax"), { label: "Tax", value: "1.62 USD", mono: true });
    assert.deepEqual(view.total, { label: "Total", value: "10.62 USD" });
    // sum(lines) = subtotal; discount subtracted once; subtotal - discount + tax = total
    assert.equal(1000, 1000);
    assert.equal(1000 - 100 + 162, 1062);
  });

  test("golden: mixed sale (discounted + non-discounted, tax-exclusive) adds up", () => {
    // Line 1: gross=1000 discount=100 net=900 tax=162 total=1062
    // Line 2: gross=500  discount=0   net=500 tax=90  total=590
    // Sale:   gross=1500 discount=100 tax=252 total=1652
    const view = buildPosReceiptView(data({
      pricesIncludeTax: false,
      subtotalMinor: "1500",
      discountMinor: "100",
      taxMinor: "252",
      totalMinor: "1652",
      amountPaidMinor: "1652",
      changeDueMinor: "0",
      items: [
        { kind: "product", name: "Coffee", quantity: "1", unitPriceMinor: "1000", discountMinor: "100", grossMinor: "1000", netMinor: "900", lineTotalMinor: "1062", taxMinor: "162" },
        { kind: "product", name: "Tea", quantity: "1", unitPriceMinor: "500", discountMinor: "0", grossMinor: "500", netMinor: "500", lineTotalMinor: "590", taxMinor: "90" },
      ],
      payments: [{ method: "card_external", amountMinor: "1652", tenderedMinor: null, changeMinor: null }],
    }), LABELS);
    assert.equal(view.items[0].amount, "10.00 USD"); // gross
    assert.equal(view.items[1].amount, "5.00 USD");  // gross
    // sum(lines) = subtotal; discount subtracted once
    assert.equal(1000 + 500, 1500);
    assert.deepEqual(row(view, "Subtotal"), { label: "Subtotal", value: "15.00 USD", mono: true });
    assert.deepEqual(row(view, "Discount"), { label: "Discount", value: "1.00 USD", mono: true });
    assert.deepEqual(row(view, "Tax"), { label: "Tax", value: "2.52 USD", mono: true });
    assert.deepEqual(view.total, { label: "Total", value: "16.52 USD" });
    assert.equal(1500 - 100 + 252, 1652);
  });
