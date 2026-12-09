/**
 * lib/rental/__tests__/receipt-content.test.ts
 *
 * Golden tests for the pure rental receipt content builder. No DB, no render.
 * Golden values were generated from the original RentalReceipt.tsx logic
 * (formatUtc, depositNote, rows) using the same money function.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { rentalReceiptContent } from "../receipt-content.ts";
import type { RentalReceiptData } from "../receipt-data.ts";

const money = (a: number, c: string) => `${c} ${a.toFixed(2)}`;

const CASE_1: RentalReceiptData = {
  bookingNumber: "BK-2026-0001",
  businessName: "Acme Rentals",
  customerName: "Jane Doe",
  startsAt: "2026-06-01T10:00:00.000Z",
  endsAt: "2026-06-03T10:00:00.000Z",
  currency: "USD",
  rentalAmount: 150,
  amountPaid: 150,
  balanceDue: 0,
  paidAt: "2026-06-01T09:00:00.000Z",
  depositRequired: 0,
  depositCollected: 0,
  depositRetained: 0,
  depositStatus: "none",
  depositRetentionReason: null,
  lateFeeAmount: 0,
  lateFeeStatus: "none",
  paymentReference: "pi_1234567890abcdef",
  paymentStatus: "paid",
  scanCode: "K1-ABC123",
};

const CASE_2: RentalReceiptData = {
  bookingNumber: "BK-2026-0002",
  businessName: "Acme Rentals",
  customerName: "John Smith",
  startsAt: "2026-07-10T08:30:00.000Z",
  endsAt: "2026-07-12T08:30:00.000Z",
  currency: "USD",
  rentalAmount: 300,
  amountPaid: 200,
  balanceDue: 100,
  paidAt: "2026-07-10T08:00:00.000Z",
  depositRequired: 100,
  depositCollected: 50,
  depositRetained: 20,
  depositStatus: "retained",
  depositRetentionReason: "Damaged goods",
  lateFeeAmount: 0,
  lateFeeStatus: "none",
  paymentReference: null,
  paymentStatus: "partial",
  scanCode: null,
};

const CASE_3: RentalReceiptData = {
  bookingNumber: "BK-2026-0003",
  businessName: "City Cars",
  customerName: "Alex Lee",
  startsAt: "2026-08-01T12:00:00.000Z",
  endsAt: "2026-08-02T12:00:00.000Z",
  currency: "EUR",
  rentalAmount: 80,
  amountPaid: 85.5,
  balanceDue: 0,
  paidAt: "2026-08-03T10:00:00.000Z",
  depositRequired: 0,
  lateFeeAmount: 5.5,
  lateFeeStatus: "overdue",
  paymentReference: null,
  paymentStatus: "paid",
};

const CASE_4: RentalReceiptData = {
  bookingNumber: "BK-2026-0004",
  businessName: "Downtown Rentals",
  customerName: "Sam Patel",
  startsAt: "2026-10-05T09:00:00.000Z",
  endsAt: "2026-10-06T09:00:00.000Z",
  currency: "GBP",
  rentalAmount: 60,
  amountPaid: 60,
  balanceDue: 0,
  paidAt: "2026-10-05T09:15:00.000Z",
  depositRequired: 0,
  lateFeeAmount: 0,
  lateFeeStatus: "none",
  paymentReference: "pi_3ABCDEFGH123",
  paymentStatus: "paid",
  paymentMethod: "Card terminal",
  scanCode: null,
};

describe("rentalReceiptContent", () => {
  test("case 1: fully paid online, no deposit, no late fee", () => {
    const out = rentalReceiptContent(CASE_1, money);
    assert.deepStrictEqual(out.rows, [
      {
        label: "Booking",
        value: "BK-2026-0001",
        mono: true,
        emphasis: true,
      },
      {
        label: "Customer",
        value: "Jane Doe",
      },
      {
        label: "Pickup",
        value: "1 Jun 2026, 10:00 UTC",
      },
      {
        label: "Return",
        value: "3 Jun 2026, 10:00 UTC",
      },
      {
        label: "Rental charge",
        value: "USD 150.00",
      },
      {
        label: "Paid online",
        value: "USD 150.00",
      },
      {
        label: "Balance due",
        value: "USD 0.00",
        emphasis: false,
      },
      {
        label: "Paid on",
        value: "1 Jun 2026, 09:00 UTC",
      },
      {
        label: "Payment ref",
        value: "90ABCDEF",
        mono: true,
      },
    ]);
    assert.deepStrictEqual(out.total, { label: "Paid online", value: "USD 150.00" });
    assert.deepStrictEqual(out.status, { label: "Paid" });
    assert.equal(out.note, "No security deposit is required for this booking.");
    assert.equal(out.reference, "BK-2026-0001");
  });

  test("case 2: balance due, deposit required 100 collected 50 retained 20 retained", () => {
    const out = rentalReceiptContent(CASE_2, money);
    assert.deepStrictEqual(out.rows, [
      {
        label: "Booking",
        value: "BK-2026-0002",
        mono: true,
        emphasis: true,
      },
      {
        label: "Customer",
        value: "John Smith",
      },
      {
        label: "Pickup",
        value: "10 Jul 2026, 08:30 UTC",
      },
      {
        label: "Return",
        value: "12 Jul 2026, 08:30 UTC",
      },
      {
        label: "Rental charge",
        value: "USD 300.00",
      },
      {
        label: "Paid online",
        value: "USD 200.00",
      },
      {
        label: "Balance due",
        value: "USD 100.00",
        emphasis: true,
      },
      {
        label: "Paid on",
        value: "10 Jul 2026, 08:00 UTC",
      },
    ]);
    assert.deepStrictEqual(out.total, { label: "Paid online", value: "USD 200.00" });
    assert.deepStrictEqual(out.status, { label: "Payment received" });
    assert.equal(
      out.note,
      "Security deposit USD 100.00 (collected USD 50.00, retained USD 20.00, retained). Collected separately from rental payment. Reason: Damaged goods",
    );
    assert.equal(out.reference, "BK-2026-0002");
  });

  test("case 3: late fee 5.5 with status overdue", () => {
    const out = rentalReceiptContent(CASE_3, money);
    assert.deepStrictEqual(out.rows, [
      {
        label: "Booking",
        value: "BK-2026-0003",
        mono: true,
        emphasis: true,
      },
      {
        label: "Customer",
        value: "Alex Lee",
      },
      {
        label: "Pickup",
        value: "1 Aug 2026, 12:00 UTC",
      },
      {
        label: "Return",
        value: "2 Aug 2026, 12:00 UTC",
      },
      {
        label: "Rental charge",
        value: "EUR 80.00",
      },
      {
        label: "Late fee",
        value: "EUR 5.50 (overdue)",
      },
      {
        label: "Paid online",
        value: "EUR 85.50",
      },
      {
        label: "Balance due",
        value: "EUR 0.00",
        emphasis: false,
      },
      {
        label: "Paid on",
        value: "3 Aug 2026, 10:00 UTC",
      },
    ]);
    assert.deepStrictEqual(out.total, { label: "Paid online", value: "EUR 85.50" });
    assert.deepStrictEqual(out.status, { label: "Paid" });
    assert.equal(out.note, "No security deposit is required for this booking.");
    assert.equal(out.reference, "BK-2026-0003");
  });

  test("case 4: staff receipt with payment method and payment reference", () => {
    const out = rentalReceiptContent(CASE_4, money);
    assert.deepStrictEqual(out.rows, [
      {
        label: "Booking",
        value: "BK-2026-0004",
        mono: true,
        emphasis: true,
      },
      {
        label: "Customer",
        value: "Sam Patel",
      },
      {
        label: "Pickup",
        value: "5 Oct 2026, 09:00 UTC",
      },
      {
        label: "Return",
        value: "6 Oct 2026, 09:00 UTC",
      },
      {
        label: "Rental charge",
        value: "GBP 60.00",
      },
      {
        label: "Paid",
        value: "GBP 60.00",
      },
      {
        label: "Balance due",
        value: "GBP 0.00",
        emphasis: false,
      },
      {
        label: "Paid on",
        value: "5 Oct 2026, 09:15 UTC",
      },
      {
        label: "Method",
        value: "Card terminal",
      },
      {
        label: "Payment ref",
        value: "DEFGH123",
        mono: true,
      },
    ]);
    assert.deepStrictEqual(out.total, { label: "Paid", value: "GBP 60.00" });
    assert.deepStrictEqual(out.status, { label: "Paid" });
    assert.equal(out.note, "No security deposit is required for this booking.");
    assert.equal(out.reference, "BK-2026-0004");
  });

  test("deposit note uses whole currency units (guards unit bug)", () => {
    const out = rentalReceiptContent(CASE_2, money);
    assert.match(out.note ?? "", /USD 100\.00/);
  });

  test("missing dates fall back to an em dash", () => {
    const out = rentalReceiptContent(
      { ...CASE_1, paidAt: null, endsAt: "not-a-date" },
      money,
    );
    const returnRow = out.rows.find((row) => row.label === "Return");
    const paidOnRow = out.rows.find((row) => row.label === "Paid on");
    assert.equal(returnRow?.value, "\u2014");
    assert.equal(paidOnRow?.value, "\u2014");
  });

  test("scan code passes through", () => {
    assert.equal(rentalReceiptContent(CASE_1, money).scanCode, "K1-ABC123");
    assert.equal(rentalReceiptContent(CASE_2, money).scanCode, null);
  });
});
