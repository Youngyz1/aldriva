/**
 * lib/pos/shift-report.ts
 *
 * Pure mappers/formatters for closed-shift reports. No React, no Intl,
 * no toLocale*, no Number(), no parseFloat. Money math uses BigInt.
 */

export function isSafeCursorTimestamp(s: string): boolean {
  if (typeof s !== "string" || s.length < 20 || s.length > 40) return false;
  // Strict ISO-8601 shape; no comma/paren/space/SQL fragments.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:?\d{2})$/.test(s)) return false;
  if (s.includes(",") || s.includes("(") || s.includes(")") || s.includes(" ")) return false;
  const t = new Date(s).getTime();
  return Number.isFinite(t);
}

import { formatMinorForDisplay } from "./open-shift-input.ts";
import { formatSignedMinor } from "./close-shift-input.ts";
import { formatReceiptDate } from "./receipt-view.ts";

export type ShiftReportRaw = {
  id: string;
  registerId: string;
  registerName: string;
  registerCode: string;
  status: "closed" | "force_closed";
  currency: string;
  openingFloatMinor: string;
  expectedCashMinor: string | null;
  countedCashMinor: string | null;
  cashDifferenceMinor: string | null;
  differenceReason: string | null;
  openedAt: string;
  closedAt: string;
  cashierName: string | null;
};

export type ShiftReportRowBase = {
  id: string;
  registerId: string;
  registerName: string;
  registerCode: string;
  status: "closed" | "force_closed";
  currency: string;
  openedAt: string;
  closedAt: string;
  cashierName: string | null;
};

export type ShiftReportRowWithCash = ShiftReportRowBase & {
  openingFloat: string;
  expected: string | null;
  counted: string | null;
  difference: string | null;
  reason: string | null;
};

export type ShiftReportRow = ShiftReportRowBase | ShiftReportRowWithCash;

function moneyOrNull(minor: string | null, currency: string): string | null {
  if (minor === null) return null;
  return formatMinorForDisplay(minor, currency) ?? `${minor} ${currency}`;
}

function signedMoneyOrNull(minor: string | null, currency: string): string | null {
  if (minor === null) return null;
  return formatSignedMinor(minor, currency) ?? `${minor} ${currency}`;
}

export function shiftRowView(raw: ShiftReportRaw, includeCash: false): ShiftReportRowBase;
export function shiftRowView(raw: ShiftReportRaw, includeCash: true): ShiftReportRowWithCash;
export function shiftRowView(raw: ShiftReportRaw, includeCash: boolean): ShiftReportRowBase | ShiftReportRowWithCash {
  const base: ShiftReportRowBase = {
    id: raw.id,
    registerId: raw.registerId,
    registerName: raw.registerName,
    registerCode: raw.registerCode,
    status: raw.status,
    currency: raw.currency,
    openedAt: formatReceiptDate(raw.openedAt) ?? raw.openedAt,
    closedAt: formatReceiptDate(raw.closedAt) ?? raw.closedAt,
    cashierName: raw.cashierName,
  };
  if (!includeCash) return base;
  return {
    ...base,
    openingFloat: formatMinorForDisplay(raw.openingFloatMinor, raw.currency) ?? `${raw.openingFloatMinor} ${raw.currency}`,
    expected: moneyOrNull(raw.expectedCashMinor, raw.currency),
    counted: moneyOrNull(raw.countedCashMinor, raw.currency),
    difference: signedMoneyOrNull(raw.cashDifferenceMinor, raw.currency),
    reason: raw.differenceReason,
  };
}

export type PaymentMethodTotal = {
  method: string;
  count: number;
  totalMinor: string;
  total: string;
};

export type PaymentTotals = {
  byMethod: PaymentMethodTotal[];
  grandTotalMinor: string;
  grandTotal: string;
};

/**
 * Sums captured payment amounts by method. Cash first, then alphabetical.
 * Grand total is the sum of all amounts. Uses BigInt only.
 */
export function sumPaymentsByMethod(
  payments: { method: string; amountMinor: string }[],
  currency: string,
): PaymentTotals {
  const map = new Map<string, { count: number; total: bigint }>();
  let grand = BigInt(0);
  for (const p of payments) {
    const amount = BigInt(p.amountMinor);
    grand += amount;
    const prev = map.get(p.method);
    if (prev) {
      prev.count += 1;
      prev.total += amount;
    } else {
      map.set(p.method, { count: 1, total: amount });
    }
  }

  const methods = Array.from(map.keys()).sort((a, b) => {
    if (a === "cash" && b !== "cash") return -1;
    if (b === "cash" && a !== "cash") return 1;
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  });

  const byMethod: PaymentMethodTotal[] = methods.map((method) => {
    const entry = map.get(method)!;
    const totalMinor = entry.total.toString();
    return {
      method,
      count: entry.count,
      totalMinor,
      total: formatMinorForDisplay(totalMinor, currency) ?? `${totalMinor} ${currency}`,
    };
  });

  const grandTotalMinor = grand.toString();
  return {
    byMethod,
    grandTotalMinor,
    grandTotal: formatMinorForDisplay(grandTotalMinor, currency) ?? `${grandTotalMinor} ${currency}`,
  };
}

export type CashStatementInput = {
  openingFloatMinor: string;
  cashSalesMinor: string;
  cashRefundsMinor?: string;
  cashPayInsMinor?: string;
  cashPayOutsMinor?: string;
  expectedCashMinor: string;
  countedCashMinor: string | null;
};

export type CashStatement = {
  openingFloat: string;
  cashSales: string;
  cashRefunds: string;
  cashPayIns: string;
  cashPayOuts: string;
  expectedCash: string;
  countedCash: string | null;
  expectedMatchesComputed: boolean;
};

export type CashierNameLookup = {
  byStaffMemberId: ReadonlyMap<string, string>;
  byAuthUserId: ReadonlyMap<string, string>;
};

export function resolveShiftCashierName(input: {
  canManage: boolean;
  staffMemberId: string | null;
  cashierUserId: string;
  lookup: CashierNameLookup;
}): string | null {
  if (!input.canManage) return null;
  const staffId = input.staffMemberId;
  if (staffId) {
    const byStaff = input.lookup.byStaffMemberId.get(staffId);
    if (typeof byStaff === "string" && byStaff.trim().length > 0) return byStaff;
  }
  const byAuth = input.lookup.byAuthUserId.get(input.cashierUserId);
  if (typeof byAuth === "string" && byAuth.trim().length > 0) return byAuth;
  return null;
}

export function cashStatement(input: CashStatementInput, currency: string): CashStatement {
  const refunds = input.cashRefundsMinor ?? "0";
  const payIns = input.cashPayInsMinor ?? "0";
  const payOuts = input.cashPayOutsMinor ?? "0";
  const computed = (BigInt(input.openingFloatMinor) + BigInt(input.cashSalesMinor) - BigInt(refunds) + BigInt(payIns) - BigInt(payOuts)).toString();
  const expectedMatchesComputed = computed === input.expectedCashMinor;
  return {
    openingFloat: formatMinorForDisplay(input.openingFloatMinor, currency) ?? `${input.openingFloatMinor} ${currency}`,
    cashSales: formatMinorForDisplay(input.cashSalesMinor, currency) ?? `${input.cashSalesMinor} ${currency}`,
    cashRefunds: formatMinorForDisplay(refunds, currency) ?? `${refunds} ${currency}`,
    cashPayIns: formatMinorForDisplay(payIns, currency) ?? `${payIns} ${currency}`,
    cashPayOuts: formatMinorForDisplay(payOuts, currency) ?? `${payOuts} ${currency}`,
    expectedCash: formatMinorForDisplay(input.expectedCashMinor, currency) ?? `${input.expectedCashMinor} ${currency}`,
    countedCash: input.countedCashMinor === null
      ? null
      : (formatMinorForDisplay(input.countedCashMinor, currency) ?? `${input.countedCashMinor} ${currency}`),
    expectedMatchesComputed,
  };
}
