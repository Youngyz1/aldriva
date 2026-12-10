import assert from "node:assert/strict";
import test from "node:test";

import { cashStatement, isSafeCursorTimestamp, resolveShiftCashierName, shiftRowView, sumPaymentsByMethod } from "../shift-report.ts";

const baseRaw = {
  id: "s1",
  registerId: "r1",
  registerName: "Front",
  registerCode: "REG1",
  status: "closed" as const,
  currency: "NGN",
  openingFloatMinor: "50000",
  expectedCashMinor: "80000",
  countedCashMinor: "75000",
  cashDifferenceMinor: "-5000",
  differenceReason: "Drawer short",
  openedAt: "2026-12-09T10:00:00Z",
  closedAt: "2026-12-09T18:30:00Z",
  cashierName: null,
};

test("shiftRowView formats a closed shift with difference and reason", () => {
  const row = shiftRowView(baseRaw, true);
  assert.equal(row.status, "closed");
  assert.equal(row.openingFloat, "500.00 NGN");
  assert.equal(row.expected, "800.00 NGN");
  assert.equal(row.counted, "750.00 NGN");
  assert.equal(row.difference, "-50.00 NGN");
  assert.equal(row.reason, "Drawer short");
  assert.equal(row.openedAt, "2026-12-09 10:00 UTC");
  assert.equal(row.closedAt, "2026-12-09 18:30 UTC");
});

test("shiftRowView formats a zero-difference shift", () => {
  const row = shiftRowView({
    ...baseRaw,
    expectedCashMinor: "50000",
    countedCashMinor: "50000",
    cashDifferenceMinor: "0",
    differenceReason: null,
  }, true);
  assert.equal(row.expected, "500.00 NGN");
  assert.equal(row.counted, "500.00 NGN");
  assert.equal(row.difference, "0.00 NGN");
  assert.equal(row.reason, null);
});

test("shiftRowView handles force_closed with null counted figures", () => {
  const row = shiftRowView({
    ...baseRaw,
    status: "force_closed",
    countedCashMinor: null,
    cashDifferenceMinor: null,
    differenceReason: null,
  }, true);
  assert.equal(row.status, "force_closed");
  assert.equal(row.expected, "800.00 NGN");
  assert.equal(row.counted, null);
  assert.equal(row.difference, null);
  assert.equal(row.reason, null);
});

test("shiftRowView with includeCash=false omits cash keys", () => {
  const row = shiftRowView(baseRaw, false);
  assert.equal(row.id, "s1");
  assert.equal(row.registerName, "Front");
  assert.equal(Object.hasOwn(row, "openingFloat"), false);
  assert.equal(Object.hasOwn(row, "expected"), false);
  assert.equal(Object.hasOwn(row, "counted"), false);
  assert.equal(Object.hasOwn(row, "difference"), false);
  assert.equal(Object.hasOwn(row, "reason"), false);
});

test("shiftRowView formats negative difference with sign", () => {
  const row = shiftRowView({ ...baseRaw, cashDifferenceMinor: "-1" }, true);
  assert.equal(row.difference, "-0.01 NGN");
});

test("sumPaymentsByMethod sums multiple methods with BigInt-safe values", () => {
  const totals = sumPaymentsByMethod([
    { method: "card_external", amountMinor: "9007199254740993" }, // 2^53 + 1
    { method: "cash", amountMinor: "2500" },
    { method: "card_external", amountMinor: "2" },
    { method: "mobile_money", amountMinor: "1000" },
  ], "NGN");
  assert.deepEqual(totals.byMethod.map((m) => m.method), ["cash", "card_external", "mobile_money"]);
  assert.equal(totals.byMethod[0].totalMinor, "2500");
  assert.equal(totals.byMethod[0].count, 1);
  assert.equal(totals.byMethod[1].totalMinor, "9007199254740995");
  assert.equal(totals.byMethod[1].count, 2);
  assert.equal(totals.byMethod[2].totalMinor, "1000");
  assert.equal(totals.grandTotalMinor, "9007199254744495");
});

test("sumPaymentsByMethod puts cash first then alphabetical", () => {
  const totals = sumPaymentsByMethod([
    { method: "z_method", amountMinor: "100" },
    { method: "card_external", amountMinor: "100" },
    { method: "cash", amountMinor: "100" },
    { method: "bank_transfer", amountMinor: "100" },
  ], "USD");
  assert.deepEqual(totals.byMethod.map((m) => m.method), ["cash", "bank_transfer", "card_external", "z_method"]);
});

test("sumPaymentsByMethod returns empty breakdown and zero total for no payments", () => {
  const totals = sumPaymentsByMethod([], "USD");
  assert.deepEqual(totals.byMethod, []);
  assert.equal(totals.grandTotalMinor, "0");
  assert.equal(totals.grandTotal, "0.00 USD");
});

test("cashStatement reports match when expected equals opening + cash sales", () => {
  const stmt = cashStatement({
    openingFloatMinor: "10000",
    cashSalesMinor: "25050",
    expectedCashMinor: "35050",
    countedCashMinor: "35050",
  }, "NGN");
  assert.equal(stmt.openingFloat, "100.00 NGN");
  assert.equal(stmt.cashSales, "250.50 NGN");
  assert.equal(stmt.expectedCash, "350.50 NGN");
  assert.equal(stmt.countedCash, "350.50 NGN");
  assert.equal(stmt.expectedMatchesComputed, true);
});

test("cashStatement reports mismatch and null counted cash", () => {
  const stmt = cashStatement({
    openingFloatMinor: "10000",
    cashSalesMinor: "25050",
    expectedCashMinor: "99999",
    countedCashMinor: null,
  }, "NGN");
  assert.equal(stmt.expectedMatchesComputed, false);
  assert.equal(stmt.countedCash, null);
});

test("cashStatement includes cash refunds paid from shift (matches pos_close_shift formula)", () => {
  const stmt = cashStatement({
    openingFloatMinor: "10000",
    cashSalesMinor: "25050",
    cashRefundsMinor: "5000",
    expectedCashMinor: "30050",
    countedCashMinor: "30050",
  }, "NGN");
  assert.equal(stmt.openingFloat, "100.00 NGN");
  assert.equal(stmt.cashSales, "250.50 NGN");
  assert.equal(stmt.cashRefunds, "50.00 NGN");
  assert.equal(stmt.expectedCash, "300.50 NGN");
  assert.equal(stmt.expectedMatchesComputed, true);
});

test("cashStatement defaults cash refunds to zero", () => {
  const stmt = cashStatement({
    openingFloatMinor: "10000",
    cashSalesMinor: "25050",
    expectedCashMinor: "35050",
    countedCashMinor: null,
  }, "NGN");
  assert.equal(stmt.cashRefunds, "0.00 NGN");
  assert.equal(stmt.expectedMatchesComputed, true);
});

test("cashStatement includes cash pay ins and pay outs (matches pos_close_shift formula)", () => {
  const stmt = cashStatement({
    openingFloatMinor: "10000",
    cashSalesMinor: "25050",
    cashRefundsMinor: "5000",
    cashPayInsMinor: "2000",
    cashPayOutsMinor: "1000",
    expectedCashMinor: "31050",
    countedCashMinor: "31050",
  }, "NGN");
  assert.equal(stmt.cashPayIns, "20.00 NGN");
  assert.equal(stmt.cashPayOuts, "10.00 NGN");
  assert.equal(stmt.cashRefunds, "50.00 NGN");
  assert.equal(stmt.expectedCash, "310.50 NGN");
  assert.equal(stmt.expectedMatchesComputed, true);
});

test("cashStatement defaults cash pay ins/outs to zero", () => {
  const stmt = cashStatement({
    openingFloatMinor: "10000",
    cashSalesMinor: "25050",
    cashRefundsMinor: "5000",
    expectedCashMinor: "30050",
    countedCashMinor: null,
  }, "NGN");
  assert.equal(stmt.cashPayIns, "0.00 NGN");
  assert.equal(stmt.cashPayOuts, "0.00 NGN");
  assert.equal(stmt.expectedMatchesComputed, true);
});

test("isSafeCursorTimestamp accepts valid ISO timestamps", () => {
  assert.equal(isSafeCursorTimestamp("2026-12-09T10:00:00Z"), true);
  assert.equal(isSafeCursorTimestamp("2026-12-09T10:00:00.123Z"), true);
  assert.equal(isSafeCursorTimestamp("2026-12-09T10:00:00.123456Z"), true);
  assert.equal(isSafeCursorTimestamp("2026-12-09T10:00:00+01:00"), true);
  assert.equal(isSafeCursorTimestamp("2026-12-09T10:00:00-0530"), true);
});

test("isSafeCursorTimestamp rejects unsafe or malformed timestamps", () => {
  assert.equal(isSafeCursorTimestamp("2026-12-09T10:00:00Z,foo"), false);
  assert.equal(isSafeCursorTimestamp("2026-12-09T10:00:00Z)or("), false);
  assert.equal(isSafeCursorTimestamp("2026-12-09 10:00:00Z"), false);
  assert.equal(isSafeCursorTimestamp("not-a-date"), false);
  assert.equal(isSafeCursorTimestamp("2026-12-09T10:00:00"), false); // missing tz
  assert.equal(isSafeCursorTimestamp("2026-12-09T10:00:00Z;drop table"), false);
  assert.equal(isSafeCursorTimestamp(""), false);
});
test("shiftRowView includes cashierName for managers and keeps base fields", () => {
  const row = shiftRowView({ ...baseRaw, cashierName: "Jane Cashier" }, true);
  assert.equal(row.cashierName, "Jane Cashier");
  assert.equal(row.registerName, "Front");
});

test("shiftRowView keeps cashierName null when not resolved (fallback handled by UI)", () => {
  const row = shiftRowView({ ...baseRaw, cashierName: null }, false);
  assert.equal(row.cashierName, null);
  assert.equal(Object.hasOwn(row, "openingFloat"), false);
});

test("resolveShiftCashierName returns null when viewer cannot manage the branch", () => {
  const name = resolveShiftCashierName({
    canManage: false,
    staffMemberId: "staff-1",
    cashierUserId: "user-1",
    lookup: {
      byStaffMemberId: new Map([["staff-1", "Jane Cashier"]]),
      byAuthUserId: new Map([["user-1", "Jane Auth"]]),
    },
  });
  assert.equal(name, null);
});

test("resolveShiftCashierName prefers staff_member_id match over auth_user_id", () => {
  const name = resolveShiftCashierName({
    canManage: true,
    staffMemberId: "staff-1",
    cashierUserId: "user-1",
    lookup: {
      byStaffMemberId: new Map([["staff-1", "Jane Staff"]]),
      byAuthUserId: new Map([["user-1", "Jane Auth"]]),
    },
  });
  assert.equal(name, "Jane Staff");
});

test("resolveShiftCashierName falls back to auth_user_id when staff_member_id has no name", () => {
  const name = resolveShiftCashierName({
    canManage: true,
    staffMemberId: "staff-1",
    cashierUserId: "user-1",
    lookup: {
      byStaffMemberId: new Map(),
      byAuthUserId: new Map([["user-1", "Jane Auth"]]),
    },
  });
  assert.equal(name, "Jane Auth");
});

test("resolveShiftCashierName returns null when lookup misses or name is empty", () => {
  assert.equal(resolveShiftCashierName({
    canManage: true,
    staffMemberId: "staff-1",
    cashierUserId: "user-1",
    lookup: { byStaffMemberId: new Map([["staff-1", "   "]]), byAuthUserId: new Map([["user-1", ""]]) },
  }), null);
  assert.equal(resolveShiftCashierName({
    canManage: true,
    staffMemberId: null,
    cashierUserId: "user-1",
    lookup: { byStaffMemberId: new Map(), byAuthUserId: new Map() },
  }), null);
});
