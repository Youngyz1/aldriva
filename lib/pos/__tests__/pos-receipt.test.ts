/**
 * lib/pos/__tests__/pos-receipt.test.ts
 *
 * Shape guards for the pure POS receipt mapper. No DB, no render.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { mapReceiptData } from "../receipt.ts";

const SALE = {
  id: "11111111-1111-4111-8111-111111111111",
  receipt_number: "R-0007",
  status: "completed",
  currency: "USD",
  prices_include_tax: false,
  sold_at: "2026-12-07T14:32:09.123Z",
  subtotal_minor: "7500",
  discount_minor: "0",
  tax_minor: "0",
  tip_minor: "0",
  total_minor: "7500",
  amount_paid_minor: "7500",
  change_due_minor: "0",
};

const ITEMS = [
  {
    item_kind: "product",
    name_snapshot: "Lamp",
    quantity: "1.500",
    unit_price_minor: "5000",
    discount_minor: "0",
    gross_minor: "7500",
    net_minor: "7500",
    line_total_minor: "7500",
    tax_minor: "0",
  },
];

const PAYMENTS = [
  { method: "cash", amount_minor: "7500", tendered_minor: "10000", change_minor: "2500" },
];

describe("mapReceiptData", () => {
  test("accepts a well-formed sale, items and payments", () => {
    const data = mapReceiptData(SALE, ITEMS, PAYMENTS, "  Aldriva Shop  ");
    assert.ok(data);
    assert.equal(data.saleId, SALE.id);
    assert.equal(data.receiptNumber, "R-0007");
    assert.equal(data.businessName, "Aldriva Shop");
    assert.equal(data.items.length, 1);
    assert.deepEqual(data.items[0], {
      kind: "product",
      name: "Lamp",
      quantity: "1.500",
      unitPriceMinor: "5000",
      discountMinor: "0",
      grossMinor: "7500",
      netMinor: "7500",
      lineTotalMinor: "7500",
      taxMinor: "0",
    });
    assert.equal(data.pricesIncludeTax, false);
    assert.equal(data.payments[0].method, "cash");
    assert.equal(data.payments[0].tenderedMinor, "10000");
    assert.equal(data.payments[0].changeMinor, "2500");
  });

  test("accepts camelCase sale fields and null-ish optional payment fields", () => {
    const data = mapReceiptData(
      {
        saleId: "s-1",
        receiptNumber: "R-1",
        status: "completed",
        currency: "EUR",
        pricesIncludeTax: false,
        soldAt: "2026-12-07T14:32:09.123Z",
        subtotalMinor: "1",
        discountMinor: "0",
        taxMinor: "0",
        tipMinor: "0",
        totalMinor: "1",
        amountPaidMinor: "1",
        changeDueMinor: "0",
      },
      [{ kind: "custom", name: "Item", quantity: "1", unitPriceMinor: "1", discountMinor: "0", lineTotalMinor: "1", taxMinor: "0" }],
      [{ method: "card_external", amountMinor: "1", tenderedMinor: null, changeMinor: null }],
      null,
    );
    assert.ok(data);
    assert.equal(data.businessName, null);
    assert.equal(data.pricesIncludeTax, false);
    assert.equal(data.items[0].grossMinor, "1"); // fallback when gross_minor missing
    assert.equal(data.items[0].netMinor, "1"); // fallback to lineTotalMinor when net_minor missing
    assert.equal(data.payments[0].tenderedMinor, null);
    assert.equal(data.payments[0].changeMinor, null);
  });

  test("rejects a non-record sale", () => {
    assert.equal(mapReceiptData(null, ITEMS, PAYMENTS, null), null);
    assert.equal(mapReceiptData("sale", ITEMS, PAYMENTS, null), null);
    assert.equal(mapReceiptData([SALE], ITEMS, PAYMENTS, null), null);
  });

  test("rejects empty or invalid required sale text", () => {
    for (const key of ["id", "receipt_number", "status", "currency", "sold_at"]) {
      const bad: Record<string, unknown> = { ...SALE };
      bad[key] = "   ";
      assert.equal(mapReceiptData(bad, ITEMS, PAYMENTS, null), null, `${key} empty`);
      bad[key] = 7;
      assert.equal(mapReceiptData(bad, ITEMS, PAYMENTS, null), null, `${key} not a string`);
    }
  });

  test("rejects money fields that are not non-negative integer text", () => {
    for (const key of [
      "subtotal_minor",
      "discount_minor",
      "tax_minor",
      "tip_minor",
      "total_minor",
      "amount_paid_minor",
      "change_due_minor",
    ]) {
      for (const badValue of ["", "-1", "1.5", "abc", "1e3", "1234567890123456789"]) {
        const bad: Record<string, unknown> = { ...SALE, [key]: badValue };
        assert.equal(mapReceiptData(bad, ITEMS, PAYMENTS, null), null, `${key}=${badValue}`);
      }
    }
  });

  test("rejects items that are not a non-empty array", () => {
    assert.equal(mapReceiptData(SALE, null, PAYMENTS, null), null);
    assert.equal(mapReceiptData(SALE, "items", PAYMENTS, null), null);
    assert.equal(mapReceiptData(SALE, [], PAYMENTS, null), null);
  });

  test("rejects a bad item shape", () => {
    const badQuantity = [{ ...ITEMS[0], quantity: "1.2345" }];
    assert.equal(mapReceiptData(SALE, badQuantity, PAYMENTS, null), null);

    const badName = [{ ...ITEMS[0], name_snapshot: "  " }];
    assert.equal(mapReceiptData(SALE, badName, PAYMENTS, null), null);

    const badMoney = [{ ...ITEMS[0], line_total_minor: "-5" }];
    assert.equal(mapReceiptData(SALE, badMoney, PAYMENTS, null), null);

    const notRecord = ["Lamp"];
    assert.equal(mapReceiptData(SALE, notRecord, PAYMENTS, null), null);
  });

  test("rejects payments that are not an array or contain a bad row", () => {
    assert.equal(mapReceiptData(SALE, ITEMS, null, null), null);
    assert.equal(mapReceiptData(SALE, ITEMS, "payments", null), null);

    const badMethod = [{ ...PAYMENTS[0], method: "" }];
    assert.equal(mapReceiptData(SALE, ITEMS, badMethod, null), null);

    const badAmount = [{ ...PAYMENTS[0], amount_minor: "0.5" }];
    assert.equal(mapReceiptData(SALE, ITEMS, badAmount, null), null);

    const badTendered = [{ ...PAYMENTS[0], tendered_minor: "abc" }];
    assert.equal(mapReceiptData(SALE, ITEMS, badTendered, null), null);
  });

  test("allows an empty payments array", () => {
    const data = mapReceiptData(SALE, ITEMS, [], null);
    assert.ok(data);
    assert.equal(data.payments.length, 0);
  });

  test("trims the business name and maps empty to null", () => {
    assert.equal(mapReceiptData(SALE, ITEMS, PAYMENTS, "  Shop ")?.businessName, "Shop");
    assert.equal(mapReceiptData(SALE, ITEMS, PAYMENTS, "   ")?.businessName, null);
    assert.equal(mapReceiptData(SALE, ITEMS, PAYMENTS, null)?.businessName, null);
  });
});
