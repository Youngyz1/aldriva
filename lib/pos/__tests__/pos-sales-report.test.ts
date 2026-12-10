import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSalesReportCsv,
  businessDateString,
  businessDayUtcRange,
  isFilterDirty,
  isReportDate,
  parseReportContext,
  parseReportOptions,
  parseSalesReportPayload,
  resolveReportRange,
  type PosSalesReportPayload,
  type SalesReportCsvLabels,
} from "../sales-report.ts";
import { isMissingFunctionError } from "../errors.ts";

const BRANCH_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_B = "22222222-2222-4222-8222-222222222222";

function block(overrides: Record<string, unknown> = {}) {
  return {
    currency: "USD",
    gross_sales_minor: "10000",
    discounts_minor: "500",
    tax_minor: "800",
    total_sales_minor: "10300",
    tips_minor: "200",
    refunds_minor: "1000",
    net_total_minor: "9300",
    sales_count: 2,
    voided_sales_count: 1,
    voided_sales_total_minor: "5000",
    payment_methods: [{ method: "cash", count: 2, total_minor: "10300" }],
    refund_methods: [{ method: "cash", count: 1, total_minor: "1000" }],
    pay_ins: { count: 1, total_minor: "2000" },
    pay_outs: { count: 0, total_minor: "0" },
    cash_movements: [
      { type: "pay_in", amount_minor: "2000", reason: "Float", created_at: "2026-06-15T10:00:00Z" },
    ],
    best_sellers: [{ item_name: "=SUM(A1)", quantity: "2", net_minor: "4000" }],
    ...overrides,
  };
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    start_date: "2026-06-15",
    end_date: "2026-06-15",
    timezone: "Africa/Abidjan",
    branch_id: null,
    register_id: null,
    cashier_user_id: null,
    currency_count: 1,
    currency: "USD",
    allowed_branch_ids: [BRANCH_A],
    currencies: [block()],
    ...overrides,
  };
}

const labels: SalesReportCsvLabels = {
  fileTitle: "POS sales report",
  period: "Period",
  timezone: "Timezone",
  currency: "Currency",
  gross: "Gross",
  discounts: "Discounts",
  tax: "Tax",
  total: "Total",
  tips: "Tips",
  refunds: "Refunds",
  net: "Net",
  salesCount: "Sales",
  voidedCount: "Voided",
  voidedTotal: "Voided total",
  paymentMethods: "Payments",
  method: "Method",
  count: "Count",
  amount: "Amount",
  kind: "Kind",
  payment: "Payment",
  refund: "Refund",
  cashMovements: "Cash",
  type: "Type",
  reason: "Reason",
  payIn: "Pay in",
  payOut: "Pay out",
  bestSellers: "Best sellers",
  item: "Item",
  quantity: "Quantity",
  netAmount: "Net amount",
};

test("businessDateString uses the business calendar day, not UTC", () => {
  assert.equal(businessDateString(new Date("2026-01-01T00:30:00Z"), "Africa/Abidjan"), "2026-01-01");
  assert.equal(businessDateString(new Date("2025-12-31T23:30:00Z"), "Europe/Paris"), "2026-01-01");
  assert.equal(businessDateString(new Date("2026-01-01T00:30:00Z"), "America/New_York"), "2025-12-31");
});

test("isReportDate rejects impossible calendar dates", () => {
  assert.equal(isReportDate("2026-02-28"), true);
  assert.equal(isReportDate("2026-02-29"), false);
  assert.equal(isReportDate("2026-02-30"), false);
  assert.equal(isReportDate("2026-13-01"), false);
  assert.equal(isReportDate("15-06-2026"), false);
  assert.equal(isReportDate("2026-6-15"), false);
});

test("businessDayUtcRange returns the half-open UTC window for local dates", () => {
  assert.deepEqual(businessDayUtcRange("2026-06-15", "2026-06-15", "Africa/Abidjan"), {
    startUtc: "2026-06-15T00:00:00.000Z",
    endUtcExclusive: "2026-06-16T00:00:00.000Z",
  });
  assert.deepEqual(businessDayUtcRange("2026-01-15", "2026-01-15", "Europe/Paris"), {
    startUtc: "2026-01-14T23:00:00.000Z",
    endUtcExclusive: "2026-01-15T23:00:00.000Z",
  });
});

test("businessDayUtcRange handles the US spring-forward day", () => {
  assert.deepEqual(businessDayUtcRange("2026-03-08", "2026-03-08", "America/New_York"), {
    startUtc: "2026-03-08T05:00:00.000Z",
    endUtcExclusive: "2026-03-09T04:00:00.000Z",
  });
});

test("resolveReportRange defaults to the business's current day", () => {
  const result = resolveReportRange({
    now: new Date("2026-06-15T03:00:00Z"),
    timezone: "America/New_York",
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.startDate, "2026-06-14");
  assert.equal(result.value.endDate, "2026-06-14");
  assert.equal(result.value.timezone, "America/New_York");
  assert.equal(result.value.startUtc, "2026-06-14T04:00:00.000Z");
  assert.equal(result.value.endUtcExclusive, "2026-06-15T04:00:00.000Z");
});

test("resolveReportRange validates dates, order, length and timezone", () => {
  assert.equal(resolveReportRange({ startDate: "2026-02-30", endDate: "2026-03-01" }).ok, false);
  assert.equal(resolveReportRange({ startDate: "2026-03-02", endDate: "2026-03-01" }).ok, false);
  assert.equal(resolveReportRange({ startDate: "2026-01-01", endDate: "2027-01-03" }).ok, false);
  assert.equal(resolveReportRange({ timezone: "Mars/Olympus" }).ok, false);
  assert.equal(resolveReportRange({ startDate: "2026-01-01", endDate: "2027-01-01" }).ok, true);
});

test("parseSalesReportPayload keeps exact database strings", () => {
  const parsed = parseSalesReportPayload(payload());
  assert.ok(parsed);
  assert.equal(parsed.currency, "USD");
  assert.equal(parsed.currencies[0].grossSalesMinor, "10000");
  assert.equal(parsed.currencies[0].netTotalMinor, "9300");
  assert.equal(parsed.currencies[0].paymentMethods[0].method, "cash");
  assert.equal(parsed.currencies[0].bestSellers[0].itemName, "=SUM(A1)");
  assert.deepEqual(parsed.allowedBranchIds, [BRANCH_A]);
});

test("parseSalesReportPayload accepts a genuinely mixed-currency report", () => {
  const parsed = parseSalesReportPayload(
    payload({
      currency_count: 2,
      currency: null,
      allowed_branch_ids: [BRANCH_A, BRANCH_B],
      currencies: [block(), block({ currency: "EUR" })],
    }),
  );
  assert.ok(parsed);
  assert.equal(parsed.currency, null);
  assert.equal(parsed.currencyCount, 2);
  assert.deepEqual(parsed.currencies.map((row) => row.currency), ["USD", "EUR"]);
});

test("parseSalesReportPayload rejects inconsistent or invented data", () => {
  assert.equal(parseSalesReportPayload(null), null);
  assert.equal(parseSalesReportPayload(payload({ currency_count: 2 })), null);
  assert.equal(parseSalesReportPayload(payload({ currency: "EUR" })), null);
  assert.equal(parseSalesReportPayload(payload({ allowed_branch_ids: ["not-a-uuid"] })), null);
  assert.equal(
    parseSalesReportPayload(payload({ currencies: [block({ total_sales_minor: "10.00" })] })),
    null,
  );
  assert.equal(
    parseSalesReportPayload(payload({ currencies: [block({ sales_count: -1 })] })),
    null,
  );
  assert.equal(parseSalesReportPayload(payload({ timezone: "Mars/Olympus" })), null);
  assert.equal(
    parseSalesReportPayload(payload({ start_date: "2026-02-30", end_date: "2026-02-30" })),
    null,
  );
});

test("parseReportContext requires the branch decision", () => {
  assert.deepEqual(
    parseReportContext({
      timezone: "Europe/Paris",
      currency: "EUR",
      all_branches: false,
      allowed_branch_ids: [BRANCH_A],
    }),
    { timezone: "Europe/Paris", currency: "EUR", allBranches: false, allowedBranchIds: [BRANCH_A] },
  );
  assert.equal(parseReportContext({ timezone: "UTC", currency: null, allowed_branch_ids: [] }), null);
  assert.equal(
    parseReportContext({
      timezone: "UTC",
      currency: null,
      all_branches: true,
      allowed_branch_ids: ["bad"],
    }),
    null,
  );
});

test("parseReportOptions validates the context filter lists", () => {
  const raw = {
    timezone: "Europe/Paris",
    currency: "EUR",
    all_branches: false,
    allowed_branch_ids: [BRANCH_A],
    branches: [{ id: BRANCH_A, label: "Main" }],
    registers: [
      { id: "33333333-3333-4333-8333-333333333333", name: "Counter", code: "C1", branch_id: BRANCH_A },
    ],
    cashiers: [{ id: "44444444-4444-4444-8444-444444444444", name: "Ada" }],
  };

  const parsed = parseReportOptions(raw);
  assert.ok(parsed);
  assert.equal(parsed.timezone, "Europe/Paris");
  assert.equal(parsed.allBranches, false);
  assert.deepEqual(parsed.branches, [{ id: BRANCH_A, label: "Main" }]);
  assert.equal(parsed.registers[0].branchId, BRANCH_A);
  assert.equal(parsed.cashiers[0].name, "Ada");

  assert.equal(parseReportOptions({ ...raw, branches: "nope" }), null);
  assert.equal(parseReportOptions({ ...raw, branches: [{ id: "bad", label: "Main" }] }), null);
  assert.equal(
    parseReportOptions({ ...raw, registers: [{ ...raw.registers[0], branch_id: "bad" }] }),
    null,
  );
  assert.equal(
    parseReportOptions({ ...raw, cashiers: [...raw.cashiers, ...raw.cashiers] }),
    null,
  );
  assert.equal(parseReportOptions({ ...raw, timezone: "Mars/Olympus" }), null);
});

test("isFilterDirty compares every filter field", () => {  const applied = { startDate: "2026-06-01", endDate: "2026-06-15", branchId: "", registerId: "", cashierUserId: "" };
  assert.equal(isFilterDirty(applied, { ...applied }), false);
  assert.equal(isFilterDirty(applied, { ...applied, branchId: BRANCH_A }), true);
  assert.equal(isFilterDirty(applied, { ...applied, endDate: "2026-06-16" }), true);
});

test("buildSalesReportCsv writes the summary and blocks formulas", () => {
  const parsed = parseSalesReportPayload(payload());
  assert.ok(parsed);
  const csv = buildSalesReportCsv(parsed as PosSalesReportPayload, labels);
  assert.match(csv, /POS sales report/);
  assert.match(csv, /Period,2026-06-15,2026-06-15,Timezone,Africa\/Abidjan/);
  assert.match(csv, /USD,10000,500,800,10300,200,1000,9300,2,1,5000/);
  assert.ok(csv.includes("'=SUM(A1)"));
  assert.ok(!csv.includes(",=SUM(A1)"));
  assert.match(csv, /Payments/);
  assert.match(csv, /Best sellers/);
});

test("buildSalesReportCsv quotes commas and quotes in item names", () => {
  const parsed = parseSalesReportPayload(
    payload({
      currencies: [block({ best_sellers: [{ item_name: 'ACME, "Pro"', quantity: "1", net_minor: "100" }] })],
    }),
  );
  assert.ok(parsed);
  const csv = buildSalesReportCsv(parsed as PosSalesReportPayload, labels);
  assert.ok(csv.includes('"ACME, ""Pro"""'));
});

test("buildSalesReportCsv exports every currency block", () => {
  const parsed = parseSalesReportPayload(
    payload({
      currency_count: 2,
      currency: null,
      currencies: [
        block({ gross_sales_minor: "100" }),
        block({ currency: "EUR", gross_sales_minor: "200" }),
      ],
    }),
  );
  assert.ok(parsed);
  const csv = buildSalesReportCsv(parsed as PosSalesReportPayload, labels);
  assert.match(csv, /^USD,100,500,800/m);
  assert.match(csv, /^EUR,200,500,800,10300/m);
});

test("isMissingFunctionError recognises missing report RPCs", () => {
  assert.equal(isMissingFunctionError({ code: "PGRST202" }), true);
  assert.equal(isMissingFunctionError({ code: "42883" }), true);
  assert.equal(isMissingFunctionError({ code: "42501" }), false);
  assert.equal(isMissingFunctionError({ message: "no code" }), false);
  assert.equal(isMissingFunctionError(null), false);
});
