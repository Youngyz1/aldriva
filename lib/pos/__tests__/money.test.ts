/**
 * lib/pos/money.ts contract tests.
 *
 * Every money vector below is taken from docs/handoff/pos-design.md:
 *   - lines 265-273: the nine golden line examples
 *   - line 275: the sale-total example
 *   - lines 281-283: the partial-refund table
 * The exponent parity test reads migration 288's allow-list directly.
 *
 * Run: node --require ./scripts/test-server-only-alias.cjs --test lib/pos/__tests__/money.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MoneyError,
  CURRENCY_EXPONENTS,
  CURRENCY_EXPONENT_GROUPS,
  currencyExponent,
  parseDecimalToMinor,
  minorToDecimalString,
  parseQuantityToThousandths,
  divRoundHalfAwayFromZero,
  lineGrossMinor,
  lineTaxExclusive,
  lineTaxInclusive,
  totalMinor,
  allocateRefundExclusive,
  allocateRefundInclusive,
} from "../money.ts";

function assertMoneyError(fn: () => unknown, code: string): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof MoneyError, `expected MoneyError, got ${String(error)}`);
    assert.equal((error as MoneyError).code, code);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Currency exponents
// ---------------------------------------------------------------------------

test("currency exponents: XOF=0, USD=2, KWD=3", () => {
  assert.equal(currencyExponent("XOF"), 0);
  assert.equal(currencyExponent("USD"), 2);
  assert.equal(currencyExponent("KWD"), 3);
});

test("unknown or malformed currency throws pos_money_bad_currency", () => {
  // UYI is in the earlier appendix G list but not in the 288 allow-list.
  assertMoneyError(() => currencyExponent("UYI"), "pos_money_bad_currency");
  assertMoneyError(() => currencyExponent("ZZZ"), "pos_money_bad_currency");
  assertMoneyError(() => currencyExponent("US"), "pos_money_bad_currency");
  assertMoneyError(() => currencyExponent(" US"), "pos_money_bad_currency");
  assertMoneyError(() => currencyExponent("usd"), "pos_money_bad_currency");
  assertMoneyError(() => currencyExponent("Usd"), "pos_money_bad_currency");
});

test("currency table matches the three groups in migration 288", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const sqlPath = path.resolve(here, "../../../db/migration_288_pos_phase1_foundation.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");

  const startMarker = "IF v_currency NOT IN (";
  const start = sql.indexOf(startMarker);
  const end = sql.indexOf(") THEN", start);
  assert.ok(start !== -1 && end !== -1, "could not locate the 288 currency allow-list block");

  const block = sql.slice(start + startMarker.length, end);
  const zeroMarker = block.indexOf("-- exponent 0");
  const threeMarker = block.indexOf("-- exponent 3");
  const twoMarker = block.indexOf("-- exponent 2");
  assert.ok(
    zeroMarker !== -1 && threeMarker !== -1 && twoMarker !== -1,
    "could not locate the exponent group markers in 288",
  );

  const codes = (part: string): string[] =>
    Array.from(part.matchAll(/'([A-Z]{3})'/g), (match) => match[1]);

  const sqlZero = codes(block.slice(zeroMarker, threeMarker));
  const sqlThree = codes(block.slice(threeMarker, twoMarker));
  const sqlTwo = codes(block.slice(twoMarker));

  assert.ok(sqlZero.length > 0, "exponent 0 group is empty");
  assert.ok(sqlThree.length > 0, "exponent 3 group is empty");
  assert.ok(sqlTwo.length > 0, "exponent 2 group is empty");

  // Group-for-group equality with the exported table.
  assert.deepEqual([...CURRENCY_EXPONENT_GROUPS.zero].sort(), [...sqlZero].sort());
  assert.deepEqual([...CURRENCY_EXPONENT_GROUPS.three].sort(), [...sqlThree].sort());
  assert.deepEqual([...CURRENCY_EXPONENT_GROUPS.two].sort(), [...sqlTwo].sort());

  // And every code resolves to the exponent of the group it came from.
  for (const code of sqlZero) assert.equal(currencyExponent(code), 0, `${code} must be exponent 0`);
  for (const code of sqlThree) assert.equal(currencyExponent(code), 3, `${code} must be exponent 3`);
  for (const code of sqlTwo) assert.equal(currencyExponent(code), 2, `${code} must be exponent 2`);

  const sqlCodes = new Set([...sqlZero, ...sqlThree, ...sqlTwo]);
  assert.equal(CURRENCY_EXPONENTS.size, sqlCodes.size, "TS currency count must equal the 288 count");
  for (const code of CURRENCY_EXPONENTS.keys()) {
    assert.ok(sqlCodes.has(code), `${code} is in the TS table but not in migration 288`);
  }
});

// ---------------------------------------------------------------------------
// Exact parsing
// ---------------------------------------------------------------------------

test("parseDecimalToMinor parses each exponent group exactly", () => {
  assert.equal(parseDecimalToMinor("1234", "XOF"), BigInt(1234));
  assert.equal(parseDecimalToMinor("10.50", "USD"), BigInt(1050));
  assert.equal(parseDecimalToMinor("10.5", "USD"), BigInt(1050));
  assert.equal(parseDecimalToMinor("1.234", "KWD"), BigInt(1234));
  assert.equal(parseDecimalToMinor("-0.05", "USD"), BigInt(-5));
  assert.equal(parseDecimalToMinor("-5", "USD"), BigInt(-500));
  assert.equal(parseDecimalToMinor("0", "USD"), BigInt(0));
  assert.equal(parseDecimalToMinor("-0.00", "USD"), BigInt(0));
});

test("parseDecimalToMinor allows trailing zeros beyond the exponent", () => {
  // Matches scale(trim_scale(...)) in migration 290.
  assert.equal(parseDecimalToMinor("12.500", "USD"), BigInt(1250));
  assert.equal(parseDecimalToMinor("1.2340", "KWD"), BigInt(1234));
  assert.equal(parseDecimalToMinor("12.00", "XOF"), BigInt(12));
});

test("parseDecimalToMinor rejects nonzero digits beyond the exponent", () => {
  assertMoneyError(() => parseDecimalToMinor("12.505", "USD"), "pos_money_bad_decimals");
  assertMoneyError(() => parseDecimalToMinor("1.2345", "KWD"), "pos_money_bad_decimals");
  assertMoneyError(() => parseDecimalToMinor("12.5", "XOF"), "pos_money_bad_decimals");
});

test("parseDecimalToMinor rejects bad formats", () => {
  const bad = ["1,5", "1 234", "$5", "+5", "1e3", "", ".5", "5.", "-", "1.2.3", " 5", "5 "];
  for (const value of bad) {
    assertMoneyError(() => parseDecimalToMinor(value, "USD"), "pos_money_bad_format");
  }
});

test("parseQuantityToThousandths is exact at three decimals", () => {
  assert.equal(parseQuantityToThousandths("1"), BigInt(1000));
  assert.equal(parseQuantityToThousandths("1.5"), BigInt(1500));
  assert.equal(parseQuantityToThousandths("0.001"), BigInt(1));
  assert.equal(parseQuantityToThousandths("-1.5"), BigInt(-1500));
  // Trailing zeros beyond 3 are exact, matching numeric(14,3) / trim_scale.
  assert.equal(parseQuantityToThousandths("1.5000"), BigInt(1500));
  assertMoneyError(() => parseQuantityToThousandths("1.5001"), "pos_money_bad_decimals");
  assertMoneyError(() => parseQuantityToThousandths("1,5"), "pos_money_bad_format");
});

test("minorToDecimalString renders exactly the exponent's decimals", () => {
  assert.equal(minorToDecimalString(BigInt(1234), "XOF"), "1234");
  assert.equal(minorToDecimalString(BigInt(1050), "USD"), "10.50");
  assert.equal(minorToDecimalString(BigInt(-5), "USD"), "-0.05");
  assert.equal(minorToDecimalString(BigInt(1234), "KWD"), "1.234");
  assert.equal(minorToDecimalString(BigInt(0), "USD"), "0.00");
  assert.equal(minorToDecimalString(BigInt(-1234), "KWD"), "-1.234");
});

test("number-typed inputs are rejected everywhere", () => {
  assertMoneyError(
    () => parseDecimalToMinor(12 as unknown as string, "USD"),
    "pos_money_bad_format",
  );
  assertMoneyError(
    () => minorToDecimalString(1050 as unknown as bigint, "USD"),
    "pos_money_bad_format",
  );
  assertMoneyError(
    () => parseQuantityToThousandths(1.5 as unknown as string),
    "pos_money_bad_format",
  );
  assertMoneyError(
    () => lineGrossMinor(100 as unknown as bigint, BigInt(1)),
    "pos_money_bad_format",
  );
  assertMoneyError(
    () => divRoundHalfAwayFromZero(1 as unknown as bigint, BigInt(2)),
    "pos_money_bad_format",
  );
  assertMoneyError(
    () =>
      lineTaxExclusive({
        unitPriceMinor: 100 as unknown as bigint,
        qtyThousandths: BigInt(1),
        taxRateBps: BigInt(0),
      }),
    "pos_money_bad_format",
  );
});

// ---------------------------------------------------------------------------
// Rounding
// ---------------------------------------------------------------------------

test("divide rounds half away from zero, including negatives", () => {
  assert.equal(divRoundHalfAwayFromZero(BigInt(5), BigInt(2)), BigInt(3)); // 2.5 -> 3
  assert.equal(divRoundHalfAwayFromZero(BigInt(-5), BigInt(2)), BigInt(-3)); // -2.5 -> -3
  assert.equal(divRoundHalfAwayFromZero(BigInt(4), BigInt(2)), BigInt(2));
  assert.equal(divRoundHalfAwayFromZero(BigInt(-4), BigInt(2)), BigInt(-2));
  assert.equal(divRoundHalfAwayFromZero(BigInt(1), BigInt(3)), BigInt(0)); // 0.333 -> 0
  assert.equal(divRoundHalfAwayFromZero(BigInt(-1), BigInt(3)), BigInt(0)); // -0.333 -> 0
  assertMoneyError(
    () => divRoundHalfAwayFromZero(BigInt(1), BigInt(0)),
    "pos_money_bad_divisor",
  );
  assertMoneyError(
    () => divRoundHalfAwayFromZero(BigInt(1), BigInt(-2)),
    "pos_money_bad_divisor",
  );
});

test("lineGrossMinor rounds half away from zero, including negatives", () => {
  assert.equal(lineGrossMinor(BigInt(333), BigInt(1500)), BigInt(500)); // 499.5 -> 500
  assert.equal(lineGrossMinor(BigInt(-333), BigInt(1500)), BigInt(-500)); // -499.5 -> -500
});

// ---------------------------------------------------------------------------
// Golden line examples: docs/handoff/pos-design.md lines 265-273
// ---------------------------------------------------------------------------

test("golden line 265: XOF exclusive", () => {
  const result = lineTaxExclusive({
    unitPriceMinor: BigInt(1000),
    qtyThousandths: BigInt(2000),
    discountMinor: BigInt(100),
    taxRateBps: BigInt(1800),
  });
  assert.equal(result.grossMinor, BigInt(2000));
  assert.equal(result.netMinor, BigInt(1900));
  assert.equal(result.taxMinor, BigInt(342));
  assert.equal(result.lineTotalMinor, BigInt(2242));
});

test("golden line 266: XOF inclusive", () => {
  const result = lineTaxInclusive({
    unitPriceMinor: BigInt(1000),
    qtyThousandths: BigInt(2000),
    discountMinor: BigInt(100),
    taxRateBps: BigInt(1800),
  });
  assert.equal(result.grossMinor, BigInt(2000));
  assert.equal(result.netMinor, BigInt(1900));
  assert.equal(result.taxMinor, BigInt(290));
  assert.equal(result.lineTotalMinor, BigInt(1900));
});

test("golden line 267: NGN exclusive", () => {
  const result = lineTaxExclusive({
    unitPriceMinor: BigInt(150000),
    qtyThousandths: BigInt(1000),
    discountMinor: BigInt(0),
    taxRateBps: BigInt(750),
  });
  assert.equal(result.grossMinor, BigInt(150000));
  assert.equal(result.netMinor, BigInt(150000));
  assert.equal(result.taxMinor, BigInt(11250));
  assert.equal(result.lineTotalMinor, BigInt(161250));
});

test("golden line 268: NGN inclusive", () => {
  const result = lineTaxInclusive({
    unitPriceMinor: BigInt(150000),
    qtyThousandths: BigInt(1000),
    discountMinor: BigInt(0),
    taxRateBps: BigInt(750),
  });
  assert.equal(result.grossMinor, BigInt(150000));
  assert.equal(result.netMinor, BigInt(150000));
  assert.equal(result.taxMinor, BigInt(10465));
  assert.equal(result.lineTotalMinor, BigInt(150000));
});

test("golden line 269: USD exclusive", () => {
  const result = lineTaxExclusive({
    unitPriceMinor: BigInt(1099),
    qtyThousandths: BigInt(3000),
    discountMinor: BigInt(100),
    taxRateBps: BigInt(825),
  });
  assert.equal(result.grossMinor, BigInt(3297));
  assert.equal(result.netMinor, BigInt(3197));
  assert.equal(result.taxMinor, BigInt(264));
  assert.equal(result.lineTotalMinor, BigInt(3461));
});

test("golden line 270: USD inclusive", () => {
  const result = lineTaxInclusive({
    unitPriceMinor: BigInt(1099),
    qtyThousandths: BigInt(3000),
    discountMinor: BigInt(100),
    taxRateBps: BigInt(825),
  });
  assert.equal(result.grossMinor, BigInt(3297));
  assert.equal(result.netMinor, BigInt(3197));
  assert.equal(result.taxMinor, BigInt(244));
  assert.equal(result.lineTotalMinor, BigInt(3197));
});

test("golden line 271: NGN fractional qty, exclusive", () => {
  const result = lineTaxExclusive({
    unitPriceMinor: BigInt(333),
    qtyThousandths: BigInt(1500),
    discountMinor: BigInt(0),
    taxRateBps: BigInt(750),
  });
  assert.equal(result.grossMinor, BigInt(500));
  assert.equal(result.netMinor, BigInt(500));
  assert.equal(result.taxMinor, BigInt(38));
  assert.equal(result.lineTotalMinor, BigInt(538));
});

test("golden line 272: USD ordinary case, inclusive", () => {
  const result = lineTaxInclusive({
    unitPriceMinor: BigInt(101),
    qtyThousandths: BigInt(1000),
    discountMinor: BigInt(0),
    taxRateBps: BigInt(500),
  });
  assert.equal(result.grossMinor, BigInt(101));
  assert.equal(result.netMinor, BigInt(101));
  assert.equal(result.taxMinor, BigInt(5));
  assert.equal(result.lineTotalMinor, BigInt(101));
});

test("golden line 273: XOF true half-up boundary, inclusive", () => {
  const result = lineTaxInclusive({
    unitPriceMinor: BigInt(9),
    qtyThousandths: BigInt(1000),
    discountMinor: BigInt(0),
    taxRateBps: BigInt(2000),
  });
  assert.equal(result.grossMinor, BigInt(9));
  assert.equal(result.netMinor, BigInt(9));
  assert.equal(result.taxMinor, BigInt(1));
  assert.equal(result.lineTotalMinor, BigInt(9));
});

// ---------------------------------------------------------------------------
// Sale total: docs/handoff/pos-design.md line 275
// ---------------------------------------------------------------------------

test("golden line 275: sale total = 3461 + 200 tip = 3661", () => {
  assert.equal(totalMinor([BigInt(3461)], BigInt(200)), BigInt(3661));
  assert.equal(totalMinor([BigInt(2242), BigInt(161250)], BigInt(0)), BigInt(163492));
});

// ---------------------------------------------------------------------------
// Partial refunds: docs/handoff/pos-design.md lines 277-285
// ---------------------------------------------------------------------------

test("golden lines 281-283: exclusive partial refund, three qty-1 steps", () => {
  const steps = allocateRefundExclusive({
    originalQty: BigInt(3),
    originalNetMinor: BigInt(300),
    originalTaxMinor: BigInt(25),
    refundQtys: [BigInt(1), BigInt(1), BigInt(1)],
  });

  // Line 281-283 columns.
  assert.deepEqual(steps.map((step) => step.cumulativeTaxMinor), [BigInt(8), BigInt(17), BigInt(25)]);
  assert.deepEqual(steps.map((step) => step.refundTaxMinor), [BigInt(8), BigInt(9), BigInt(8)]);
  assert.deepEqual(steps.map((step) => step.cumulativeNetMinor), [BigInt(100), BigInt(200), BigInt(300)]);
  assert.deepEqual(steps.map((step) => step.refundNetMinor), [BigInt(100), BigInt(100), BigInt(100)]);
  assert.deepEqual(steps.map((step) => step.refundTotalMinor), [BigInt(108), BigInt(109), BigInt(108)]);
  assert.deepEqual(steps.map((step) => step.cumulativeTotalMinor), [BigInt(108), BigInt(217), BigInt(325)]);

  // Line 285: sums and every row total = net + tax.
  const totalTax = steps.reduce((sum, step) => sum + step.refundTaxMinor, BigInt(0));
  const totalNet = steps.reduce((sum, step) => sum + step.refundNetMinor, BigInt(0));
  const totalRefund = steps.reduce((sum, step) => sum + step.refundTotalMinor, BigInt(0));
  assert.equal(totalTax, BigInt(25));
  assert.equal(totalNet, BigInt(300));
  assert.equal(totalRefund, BigInt(325));
  for (const step of steps) {
    assert.equal(step.refundTotalMinor, step.refundNetMinor + step.refundTaxMinor);
  }
});

test("inclusive partial refund uses refunded net as the line total", () => {
  const steps = allocateRefundInclusive({
    originalQty: BigInt(3),
    originalNetMinor: BigInt(325),
    originalTaxMinor: BigInt(25),
    refundQtys: [BigInt(1), BigInt(1), BigInt(1)],
  });
  assert.deepEqual(steps.map((step) => step.refundNetMinor), [BigInt(108), BigInt(109), BigInt(108)]);
  assert.deepEqual(steps.map((step) => step.refundTotalMinor), [BigInt(108), BigInt(109), BigInt(108)]);
  assert.deepEqual(steps.map((step) => step.cumulativeTotalMinor), [BigInt(108), BigInt(217), BigInt(325)]);
  assert.deepEqual(steps.map((step) => step.refundTaxMinor), [BigInt(8), BigInt(9), BigInt(8)]);
  assert.deepEqual(steps.map((step) => step.cumulativeTaxMinor), [BigInt(8), BigInt(17), BigInt(25)]);
});

test("partial refund rejects invalid quantities", () => {
  assertMoneyError(
    () =>
      allocateRefundExclusive({
        originalQty: BigInt(0),
        originalNetMinor: BigInt(300),
        originalTaxMinor: BigInt(25),
        refundQtys: [BigInt(1)],
      }),
    "pos_money_bad_refund",
  );
  assertMoneyError(
    () =>
      allocateRefundExclusive({
        originalQty: BigInt(3),
        originalNetMinor: BigInt(300),
        originalTaxMinor: BigInt(25),
        refundQtys: [BigInt(4)],
      }),
    "pos_money_bad_refund",
  );
  assertMoneyError(
    () =>
      allocateRefundExclusive({
        originalQty: BigInt(3),
        originalNetMinor: BigInt(300),
        originalTaxMinor: BigInt(25),
        refundQtys: [BigInt(0)],
      }),
    "pos_money_bad_refund",
  );
});
