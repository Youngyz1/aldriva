/**
 * lib/pos/money.ts
 *
 * POS Phase 1 money helper. All money is integer minor units (`bigint`);
 * quantities are integer thousandths (`bigint`). No `number` ever enters
 * money math. Text inputs must be strings; a `number` argument is rejected.
 *
 * Rules come from docs/handoff/pos-design.md §5.2 (rounding, tax, totals,
 * refunds) and docs/handoff/pos-phase1-import-appendix.md §C (exact parsing).
 *
 * Currency exponents are copied exactly from the allow-list in
 * db/migration_288_pos_phase1_foundation.sql (lines 446-476):
 *   exponent 0: BIF, CLP, DJF, GNF, ISK, JPY, KMF, KRW, PYG, RWF, UGX, VUV, XAF, XOF, XPF
 *   exponent 3: BHD, IQD, JOD, KWD, LYD, OMR, TND
 *   exponent 2: every other code in that allow-list
 * A code outside that list throws `pos_money_bad_currency`. Do not merge in
 * another list (for example Stripe's zero-decimal set) without a migration.
 *
 * Rounding: one rule, half away from zero on `bigint`. For non-negative
 * values this is Postgres `round(numeric)` / half-up; for negative values it
 * is symmetric (away from zero), matching `round(numeric)`.
 *
 * tsconfig targets ES2017, so BigInt literals (`123n`) are not used; this file
 * uses `BigInt(...)` exclusively.
 *
 * Negative amounts: the tax and total functions deliberately reject negative
 * inputs. Refund math is handled by the allocateRefund* functions with positive
 * amounts. Signed values for refunds (appendix D7) are to be added in the
 * refund phase with their own tests.
 */

export type CurrencyExponent = 0 | 2 | 3;

/** Stable machine code + message, in the style of the SQL HINTs. */
export class MoneyError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "MoneyError";
    this.code = code;
  }
}

const EXPONENT_ZERO = [
  "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF",
  "UGX", "VUV", "XAF", "XOF", "XPF",
] as const;

const EXPONENT_THREE = [
  "BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND",
] as const;

const EXPONENT_TWO = [
  "AED", "AFN", "ALL", "AMD", "ANG", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM", "BBD", "BDT", "BGN", "BMD", "BND", "BOB", "BOV", "BRL", "BSD", "BTN", "BWP", "BYN", "BZD",
  "CAD", "CDF", "CHE", "CHF", "CHW", "COP", "COU", "CRC", "CUP", "CVE", "CZK",
  "DKK", "DOP", "DZD",
  "EGP", "ERN", "ETB", "EUR",
  "FJD", "FKP",
  "GBP", "GEL", "GHS", "GIP", "GMD", "GTQ", "GYD",
  "HKD", "HNL", "HTG", "HUF",
  "IDR", "ILS", "INR", "IRR",
  "JMD",
  "KES", "KGS", "KHR", "KPW", "KYD", "KZT",
  "LAK", "LBP", "LKR", "LRD", "LSL",
  "MAD", "MDL", "MGA", "MKD", "MMK", "MNT", "MOP", "MRU", "MUR", "MVR", "MWK", "MXN", "MXV", "MYR", "MZN",
  "NAD", "NGN", "NIO", "NOK", "NPR", "NZD",
  "PAB", "PEN", "PGK", "PHP", "PKR", "PLN",
  "QAR",
  "RON", "RSD", "RUB",
  "SAR", "SBD", "SCR", "SDG", "SEK", "SGD", "SHP", "SLE", "SOS", "SRD", "SSP", "STN", "SVC", "SYP", "SZL",
  "THB", "TJS", "TMT", "TOP", "TRY", "TTD", "TWD", "TZS",
  "UAH", "USD", "USN", "UYU", "UYW", "UZS",
  "VED", "VES", "VND",
  "WST",
  "XCD", "XCG",
  "YER",
  "ZAR", "ZMW", "ZWG",
] as const;

/** The three groups exactly as they appear in migration 288. */
export const CURRENCY_EXPONENT_GROUPS = {
  zero: EXPONENT_ZERO,
  three: EXPONENT_THREE,
  two: EXPONENT_TWO,
} as const;

const exponentMap = new Map<string, CurrencyExponent>();
for (const code of EXPONENT_ZERO) exponentMap.set(code, 0);
for (const code of EXPONENT_TWO) exponentMap.set(code, 2);
for (const code of EXPONENT_THREE) exponentMap.set(code, 3);

/** Every code the helper accepts, with its exponent. */
export const CURRENCY_EXPONENTS: ReadonlyMap<string, CurrencyExponent> = exponentMap;

const DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;
const QUANTITY_EXPONENT = 3;
const BPS_DENOMINATOR = BigInt(10000);

function pow10(exponent: number): bigint {
  let value = BigInt(1);
  for (let i = 0; i < exponent; i += 1) {
    value *= BigInt(10);
  }
  return value;
}

function assertBigInt(value: unknown, label: string): bigint {
  if (typeof value !== "bigint") {
    throw new MoneyError(
      "pos_money_bad_format",
      `${label} must be a bigint (no number in money math), got ${typeof value}`,
    );
  }
  return value;
}

function assertDecimalText(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new MoneyError(
      "pos_money_bad_format",
      `${label} must be a decimal string, got ${typeof value}`,
    );
  }
  return value;
}

interface SplitDecimal {
  negative: boolean;
  integerDigits: string;
  fractionDigits: string;
}

function splitDecimal(value: string, label: string): SplitDecimal {
  if (!DECIMAL_RE.test(value)) {
    throw new MoneyError(
      "pos_money_bad_format",
      `${label} must match -?digits(.digits)?, got ${JSON.stringify(value)}`,
    );
  }
  const negative = value.charAt(0) === "-";
  const unsigned = negative ? value.slice(1) : value;
  const dot = unsigned.indexOf(".");
  return {
    negative,
    integerDigits: dot === -1 ? unsigned : unsigned.slice(0, dot),
    fractionDigits: dot === -1 ? "" : unsigned.slice(dot + 1),
  };
}

/**
 * Exact fraction truncation. Trailing zeros beyond the exponent are allowed
 * (matches `scale(trim_scale(...))` in migration 290); any nonzero digit
 * beyond the exponent throws. Never rounds.
 */
function truncateExactFraction(fractionDigits: string, exponent: number, label: string): string {
  if (fractionDigits.length <= exponent) return fractionDigits;
  const excess = fractionDigits.slice(exponent);
  if (/[1-9]/.test(excess)) {
    throw new MoneyError(
      "pos_money_bad_decimals",
      `${label} has nonzero digits beyond ${exponent} decimal(s)`,
    );
  }
  return fractionDigits.slice(0, exponent);
}

/** ISO 4217 exponent (0, 2 or 3) for a code in the 288 allow-list. */
export function currencyExponent(currency: string): CurrencyExponent {
  if (typeof currency !== "string") {
    throw new MoneyError("pos_money_bad_currency", "currency must be an ISO 4217 string");
  }
  const code = currency;
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new MoneyError(
      "pos_money_bad_currency",
      `currency must be a 3-letter ISO 4217 code, got ${JSON.stringify(currency)}`,
    );
  }
  const exponent = CURRENCY_EXPONENTS.get(code);
  if (exponent === undefined) {
    throw new MoneyError(
      "pos_money_bad_currency",
      `currency is not in the migration 288 allow-list: ${code}`,
    );
  }
  return exponent;
}

/**
 * Parse an exact decimal string into minor units.
 *
 * Accepted shape: optional leading minus, digits, optional dot + digits.
 * Rejected: spaces, commas, currency symbols, plus sign, exponent notation,
 * empty string, ".5", "5.". Trailing zeros beyond the exponent are allowed;
 * a nonzero digit beyond the exponent throws `pos_money_bad_decimals`.
 * Never rounds.
 */
export function parseDecimalToMinor(text: string, currency: string): bigint {
  const value = assertDecimalText(text, "text");
  const exponent = currencyExponent(currency);
  const parsed = splitDecimal(value, "text");
  const fractionDigits = truncateExactFraction(parsed.fractionDigits, exponent, "text");
  const scale = pow10(exponent);
  let minor = BigInt(parsed.integerDigits) * scale;
  if (exponent > 0 && fractionDigits.length > 0) {
    minor += BigInt(fractionDigits.padEnd(exponent, "0"));
  }
  return parsed.negative && minor !== BigInt(0) ? -minor : minor;
}

/** Parse an exact quantity string into thousandths (max 3 significant decimals). */
export function parseQuantityToThousandths(text: string): bigint {
  const value = assertDecimalText(text, "text");
  const parsed = splitDecimal(value, "text");
  const fractionDigits = truncateExactFraction(parsed.fractionDigits, QUANTITY_EXPONENT, "text");
  let thousandths = BigInt(parsed.integerDigits) * BigInt(1000);
  if (fractionDigits.length > 0) {
    thousandths += BigInt(fractionDigits.padEnd(QUANTITY_EXPONENT, "0"));
  }
  return parsed.negative && thousandths !== BigInt(0) ? -thousandths : thousandths;
}

/** Exact decimal string with exactly the currency exponent's decimals. */
export function minorToDecimalString(minor: bigint, currency: string): string {
  const value = assertBigInt(minor, "minor");
  const exponent = currencyExponent(currency);
  const negative = value < BigInt(0);
  const absolute = negative ? -value : value;
  const sign = negative ? "-" : "";
  if (exponent === 0) return sign + absolute.toString();
  const scale = pow10(exponent);
  const whole = absolute / scale;
  const fraction = absolute % scale;
  return sign + whole.toString() + "." + fraction.toString().padStart(exponent, "0");
}

/**
 * Divide and round half away from zero. For non-negative values this is
 * half-up, matching Postgres `round(numeric)`; negatives round symmetrically.
 * The denominator must be positive.
 */
export function divRoundHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  const n = assertBigInt(numerator, "numerator");
  const d = assertBigInt(denominator, "denominator");
  if (d <= BigInt(0)) {
    throw new MoneyError("pos_money_bad_divisor", "denominator must be positive");
  }
  const negative = n < BigInt(0);
  const absolute = negative ? -n : n;
  const quotient = absolute / d;
  const remainder = absolute % d;
  const rounded = remainder * BigInt(2) >= d ? quotient + BigInt(1) : quotient;
  return negative ? -rounded : rounded;
}

/** round_half_up(unit_price_minor * qty / 1000). */
export function lineGrossMinor(unitPriceMinor: bigint, qtyThousandths: bigint): bigint {
  const unit = assertBigInt(unitPriceMinor, "unitPriceMinor");
  const qty = assertBigInt(qtyThousandths, "qtyThousandths");
  return divRoundHalfAwayFromZero(unit * qty, BigInt(1000));
}

export interface LineTaxParams {
  unitPriceMinor: bigint;
  qtyThousandths: bigint;
  discountMinor?: bigint;
  taxRateBps: bigint;
}

export interface LineTaxResult {
  grossMinor: bigint;
  netMinor: bigint;
  taxMinor: bigint;
  lineTotalMinor: bigint;
}

interface LineBase {
  grossMinor: bigint;
  netMinor: bigint;
  taxRateBps: bigint;
}

function lineBase(params: LineTaxParams): LineBase {
  const unit = assertBigInt(params.unitPriceMinor, "unitPriceMinor");
  const qty = assertBigInt(params.qtyThousandths, "qtyThousandths");
  const discount =
    params.discountMinor === undefined
      ? BigInt(0)
      : assertBigInt(params.discountMinor, "discountMinor");
  const rate = assertBigInt(params.taxRateBps, "taxRateBps");

  if (rate < BigInt(0) || rate > BPS_DENOMINATOR) {
    throw new MoneyError("pos_money_bad_rate", "taxRateBps must be between 0 and 10000");
  }
  if (discount < BigInt(0)) {
    throw new MoneyError("pos_money_bad_discount", "discountMinor must be >= 0");
  }

  const gross = lineGrossMinor(unit, qty);
  if (gross < BigInt(0)) {
    throw new MoneyError("pos_money_bad_amount", "gross minor must be >= 0");
  }
  if (discount > gross) {
    throw new MoneyError("pos_money_bad_discount", "discountMinor must be <= gross minor");
  }
  const net = gross - discount;
  if (net < BigInt(0)) {
    throw new MoneyError("pos_money_bad_amount", "net minor must be >= 0");
  }
  return { grossMinor: gross, netMinor: net, taxRateBps: rate };
}

/**
 * Exclusive tax (prices_include_tax=false), pos-design.md line 243:
 * tax = round_half_up(net * bps / 10000); total = net + tax.
 */
export function lineTaxExclusive(params: LineTaxParams): LineTaxResult {
  const base = lineBase(params);
  const tax = divRoundHalfAwayFromZero(base.netMinor * base.taxRateBps, BPS_DENOMINATOR);
  return {
    grossMinor: base.grossMinor,
    netMinor: base.netMinor,
    taxMinor: tax,
    lineTotalMinor: base.netMinor + tax,
  };
}

/**
 * Inclusive tax (prices_include_tax=true), pos-design.md line 244:
 * total = net; tax = total - round_half_up(total * 10000 / (10000 + bps)).
 */
export function lineTaxInclusive(params: LineTaxParams): LineTaxResult {
  const base = lineBase(params);
  const lineTotal = base.netMinor;
  const extracted = divRoundHalfAwayFromZero(
    lineTotal * BPS_DENOMINATOR,
    BPS_DENOMINATOR + base.taxRateBps,
  );
  return {
    grossMinor: base.grossMinor,
    netMinor: base.netMinor,
    taxMinor: lineTotal - extracted,
    lineTotalMinor: lineTotal,
  };
}

/** Sale total, pos-design.md line 246: sum(line_total_minor) + tip_minor. */
export function totalMinor(
  lineTotalMinors: readonly bigint[],
  tipMinor: bigint = BigInt(0),
): bigint {
  const tip = assertBigInt(tipMinor, "tipMinor");
  if (tip < BigInt(0)) {
    throw new MoneyError("pos_money_bad_amount", "tipMinor must be >= 0");
  }
  let total = BigInt(0);
  for (const lineTotal of lineTotalMinors) {
    const value = assertBigInt(lineTotal, "lineTotalMinor");
    if (value < BigInt(0)) {
      throw new MoneyError("pos_money_bad_amount", "lineTotalMinor must be >= 0");
    }
    total += value;
  }
  return total + tip;
}

export interface RefundFieldStep {
  refundQty: bigint;
  cumulativeQty: bigint;
  refundMinor: bigint;
  cumulativeMinor: bigint;
}

/**
 * Allocate one stored money field (net or tax) across refund quantity steps,
 * pos-design.md lines 252-257:
 *   cumulative_M_i = round_half_up(M * cumulative_qty_i / Q)
 *   refund_i_M = cumulative_M_i - cumulative_M_{i-1}
 * When a step closes the line (cumulative_qty == Q), cumulative_M is the
 * stored remainder M, so the final refund absorbs any rounding drift.
 */
export function allocateRefundField(
  originalMinor: bigint,
  originalQty: bigint,
  refundQtys: readonly bigint[],
): RefundFieldStep[] {
  const original = assertBigInt(originalMinor, "originalMinor");
  const quantity = assertBigInt(originalQty, "originalQty");

  if (original < BigInt(0)) {
    throw new MoneyError("pos_money_bad_refund", "originalMinor must be >= 0");
  }
  if (quantity <= BigInt(0)) {
    throw new MoneyError("pos_money_bad_refund", "originalQty must be > 0");
  }

  const steps: RefundFieldStep[] = [];
  let cumulativeQty = BigInt(0);
  let previousCumulativeMinor = BigInt(0);

  for (const refundQty of refundQtys) {
    const stepQty = assertBigInt(refundQty, "refundQty");
    if (stepQty <= BigInt(0)) {
      throw new MoneyError("pos_money_bad_refund", "refundQty must be > 0");
    }
    cumulativeQty += stepQty;
    if (cumulativeQty > quantity) {
      throw new MoneyError("pos_money_bad_refund", "refund quantities exceed originalQty");
    }

    const closesLine = cumulativeQty === quantity;
    const cumulativeMinor = closesLine
      ? original
      : divRoundHalfAwayFromZero(original * cumulativeQty, quantity);

    steps.push({
      refundQty: stepQty,
      cumulativeQty,
      refundMinor: cumulativeMinor - previousCumulativeMinor,
      cumulativeMinor,
    });
    previousCumulativeMinor = cumulativeMinor;
  }

  return steps;
}

export interface RefundStep {
  refundQty: bigint;
  refundNetMinor: bigint;
  refundTaxMinor: bigint;
  refundTotalMinor: bigint;
  cumulativeNetMinor: bigint;
  cumulativeTaxMinor: bigint;
  cumulativeTotalMinor: bigint;
}

export interface RefundAllocationParams {
  originalQty: bigint;
  originalNetMinor: bigint;
  originalTaxMinor: bigint;
  refundQtys: readonly bigint[];
}

function combineRefundSteps(
  netSteps: readonly RefundFieldStep[],
  taxSteps: readonly RefundFieldStep[],
  totalIsNet: boolean,
): RefundStep[] {
  return netSteps.map((net, index) => {
    const tax = taxSteps[index];
    const refundTotal = totalIsNet ? net.refundMinor : net.refundMinor + tax.refundMinor;
    const cumulativeTotal = totalIsNet
      ? net.cumulativeMinor
      : net.cumulativeMinor + tax.cumulativeMinor;
    return {
      refundQty: net.refundQty,
      refundNetMinor: net.refundMinor,
      refundTaxMinor: tax.refundMinor,
      refundTotalMinor: refundTotal,
      cumulativeNetMinor: net.cumulativeMinor,
      cumulativeTaxMinor: tax.cumulativeMinor,
      cumulativeTotalMinor: cumulativeTotal,
    };
  });
}

/**
 * Exclusive refund allocation, pos-design.md line 257:
 * refunded line_total = refunded net + refunded tax (never rounded separately).
 */
export function allocateRefundExclusive(params: RefundAllocationParams): RefundStep[] {
  const netSteps = allocateRefundField(params.originalNetMinor, params.originalQty, params.refundQtys);
  const taxSteps = allocateRefundField(params.originalTaxMinor, params.originalQty, params.refundQtys);
  return combineRefundSteps(netSteps, taxSteps, false);
}

/**
 * Inclusive refund allocation, pos-design.md line 257:
 * refunded line_total = refunded net; tax is the extracted component.
 */
export function allocateRefundInclusive(params: RefundAllocationParams): RefundStep[] {
  const netSteps = allocateRefundField(params.originalNetMinor, params.originalQty, params.refundQtys);
  const taxSteps = allocateRefundField(params.originalTaxMinor, params.originalQty, params.refundQtys);
  return combineRefundSteps(netSteps, taxSteps, true);
}
