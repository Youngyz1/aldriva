/**
 * lib/pos/__tests__/receipt-content.test.ts
 *
 * Pure builder tests for mapping a POS receipt view to generic ReceiptContent.
 * No DB, no render. Views are built with the real buildPosReceiptView and fixed
 * labels; the full content is asserted with deepEqual.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { posReceiptContent } from "../receipt-content.ts";
import { buildPosReceiptView, type PosReceiptLabels } from "../receipt-view.ts";
import type { PosReceiptData } from "../receipt.ts";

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
    changeDueMinor: "2500",
    items: [
      {
        kind: "product",
        name: "Lamp",
        quantity: "1.000",
        unitPriceMinor: "7500",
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

describe("posReceiptContent", () => {
  test("one-item cash sale maps the full receipt content", () => {
    const view = buildPosReceiptView(data(), LABELS);
    const out = posReceiptContent(view);

    assert.deepStrictEqual(out, {
      typeLabel: "Receipt",
      name: "Aldriva Shop",
      subtitle: null,
      status: null,
      items: [{ name: "Lamp", amount: "75.00 USD" }],
      rows: [
        { label: "Date", value: "2026-12-07 14:32 UTC" },
        { label: "Subtotal", value: "75.00 USD", mono: true },
        { label: "Tax", value: "0.00 USD", mono: true },
        { label: "Payment", value: "Cash" },
        { label: "Received", value: "100.00 USD", mono: true },
        { label: "Change due", value: "25.00 USD", mono: true },
      ],
      total: { label: "Total", value: "75.00 USD" },
      note: null,
      reference: "R-0007",
      scanCode: null,
    });
  });

  test("quantity-prefixed item names pass through unchanged (3 × and 1.5 ×)", () => {
    const view = buildPosReceiptView(
      data({
        subtotalMinor: "12500",
        totalMinor: "12500",
        amountPaidMinor: "12500",
        items: [
          {
            kind: "product",
            name: "Lamp",
            quantity: "3.000",
            unitPriceMinor: "2500",
            discountMinor: "0",
            grossMinor: "7500",
            netMinor: "7500",
            lineTotalMinor: "7500",
            taxMinor: "0",
          },
          {
            kind: "product",
            name: "Cable",
            quantity: "1.500",
            unitPriceMinor: "3334",
            discountMinor: "0",
            grossMinor: "5000",
            netMinor: "5000",
            lineTotalMinor: "5000",
            taxMinor: "0",
          },
        ],
      }),
      LABELS,
    );
    const out = posReceiptContent(view);

    assert.deepStrictEqual(out.items, [
      { name: "3 \u00d7 Lamp", amount: "75.00 USD" },
      { name: "1.5 \u00d7 Cable", amount: "50.00 USD" },
    ]);
  });

  test("card sale has no Received or Change due rows", () => {
    const view = buildPosReceiptView(
      data({
        payments: [
          { method: "card_stripe", amountMinor: "7500", tenderedMinor: null, changeMinor: null },
        ],
      }),
      LABELS,
    );
    const out = posReceiptContent(view);

    assert.deepStrictEqual(out.rows, [
      { label: "Date", value: "2026-12-07 14:32 UTC" },
      { label: "Subtotal", value: "75.00 USD", mono: true },
      { label: "Tax", value: "0.00 USD", mono: true },
      { label: "Payment", value: "Card" },
    ]);
    assert.equal(out.rows.find((row) => row.label === "Received"), undefined);
    assert.equal(out.rows.find((row) => row.label === "Change due"), undefined);
  });

  test("discount and tax sale keeps discount and tax rows and shows gross line amount", () => {
    // exclusive: gross 10000, discount 1000, net 9000, tax 900, line_total 9900
    const view = buildPosReceiptView(
      data({
        subtotalMinor: "10000",
        discountMinor: "1000",
        taxMinor: "900",
        totalMinor: "9900",
        amountPaidMinor: "9900",
        changeDueMinor: "100",
        items: [
          {
            kind: "product",
            name: "Lamp",
            quantity: "1.000",
            unitPriceMinor: "10000",
            discountMinor: "1000",
            grossMinor: "10000",
            netMinor: "9000",
            lineTotalMinor: "9900",
            taxMinor: "900",
          },
        ],
        payments: [
          { method: "cash", amountMinor: "9900", tenderedMinor: "10000", changeMinor: "100" },
        ],
      }),
      LABELS,
    );
    const out = posReceiptContent(view);

    assert.deepStrictEqual(out.items, [{ name: "Lamp", amount: "100.00 USD" }]);
    assert.deepStrictEqual(out.rows, [
      { label: "Date", value: "2026-12-07 14:32 UTC" },
      { label: "Subtotal", value: "100.00 USD", mono: true },
      { label: "Discount", value: "10.00 USD", mono: true },
      { label: "Tax", value: "9.00 USD", mono: true },
      { label: "Payment", value: "Cash" },
      { label: "Received", value: "100.00 USD", mono: true },
      { label: "Change due", value: "1.00 USD", mono: true },
    ]);
    assert.deepStrictEqual(out.total, { label: "Total", value: "99.00 USD" });
  });

  test("not-completed status is mapped to the status label", () => {
    const view = buildPosReceiptView(data({ status: "voided" }), LABELS);
    const out = posReceiptContent(view);

    assert.deepStrictEqual(out.status, { label: "Not a completed sale" });
  });
});
