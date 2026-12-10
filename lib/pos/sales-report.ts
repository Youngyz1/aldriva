/**
 * lib/pos/sales-report.ts
 *
 * Pure helpers for the POS sales report. No I/O, no Supabase, no admin client.
 * The report totals come only from the database function in migration 324;
 * these helpers normalise and validate what the function returns, resolve the
 * business-local date range, and build a formula-safe CSV.
 */

import { DEFAULT_SITE_TIMEZONE, isValidIanaTimezone } from "../date-timezone.ts";
import { encodeCsv } from "./csv-export.ts";

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONEY_RE = /^-?\d{1,18}$/;
const COUNT_RE = /^\d{1,9}$/;
const QUANTITY_RE = /^\d{1,14}(?:\.\d{1,3})?$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RANGE_DAYS = 366;

export type ReportRange = {
  startDate: string;
  endDate: string;
  timezone: string;
  startUtc: string;
  endUtcExclusive: string;
};

export type ReportRangeFailure =
  | "bad_timezone"
  | "bad_date"
  | "bad_range"
  | "range_too_long";

export type ReportRangeResult =
  | { ok: true; value: ReportRange }
  | { ok: false; reason: ReportRangeFailure };

export function isReportDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Calendar date (YYYY-MM-DD) for an instant in an IANA timezone. */
export function businessDateString(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (type: string): string => {
    const part = parts.find((item) => item.type === type);
    return part ? part.value : "";
  };
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string): number => {
    const part = parts.find((item) => item.type === type);
    return part ? Number(part.value) : 0;
  };
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

function dateOnlyUtcMs(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function addDays(date: string, days: number): string {
  const next = new Date(dateOnlyUtcMs(date) + days * 86_400_000);
  return next.toISOString().slice(0, 10);
}

/**
 * The exact half-open UTC window covered by local calendar dates in a
 * timezone. Two offset passes settle the answer across DST changes.
 */
export function businessDayUtcRange(
  startDate: string,
  endDate: string,
  timeZone: string,
): { startUtc: string; endUtcExclusive: string } {
  const startMs = dateOnlyUtcMs(startDate);
  const endMs = dateOnlyUtcMs(addDays(endDate, 1));
  const startOffset = timeZoneOffsetMs(new Date(startMs), timeZone);
  const start = startMs - timeZoneOffsetMs(new Date(startMs - startOffset), timeZone);
  const endOffset = timeZoneOffsetMs(new Date(endMs), timeZone);
  const end = endMs - timeZoneOffsetMs(new Date(endMs - endOffset), timeZone);
  return {
    startUtc: new Date(start).toISOString(),
    endUtcExclusive: new Date(end).toISOString(),
  };
}

/**
 * Resolve the requested dates in the business timezone. Missing dates mean the
 * business's current day; the range is inclusive and capped like the SQL.
 */
export function resolveReportRange(input: {
  startDate?: string | null;
  endDate?: string | null;
  timezone?: string | null;
  now?: Date;
}): ReportRangeResult {
  const timezone = (input.timezone ?? "").trim() || DEFAULT_SITE_TIMEZONE;
  if (!isValidIanaTimezone(timezone)) {
    return { ok: false, reason: "bad_timezone" };
  }

  let startDate = input.startDate ?? null;
  let endDate = input.endDate ?? null;
  if (startDate !== null && !isReportDate(startDate)) {
    return { ok: false, reason: "bad_date" };
  }
  if (endDate !== null && !isReportDate(endDate)) {
    return { ok: false, reason: "bad_date" };
  }

  if (startDate === null || endDate === null) {
    const today = businessDateString(input.now ?? new Date(), timezone);
    startDate = startDate ?? today;
    endDate = endDate ?? today;
  }

  if (endDate < startDate) return { ok: false, reason: "bad_range" };
  const days = Math.round((dateOnlyUtcMs(endDate) - dateOnlyUtcMs(startDate)) / 86_400_000);
  if (days > MAX_RANGE_DAYS) return { ok: false, reason: "range_too_long" };

  try {
    const window = businessDayUtcRange(startDate, endDate, timezone);
    return { ok: true, value: { startDate, endDate, timezone, ...window } };
  } catch {
    return { ok: false, reason: "bad_timezone" };
  }
}

export type ReportPaymentMethod = {
  method: string;
  count: number;
  totalMinor: string;
};

export type ReportCashMovement = {
  type: "pay_in" | "pay_out";
  amountMinor: string;
  reason: string;
  createdAt: string;
};

export type ReportBestSeller = {
  itemName: string;
  quantity: string;
  netMinor: string;
};

export type ReportCurrencyBlock = {
  currency: string;
  grossSalesMinor: string;
  discountsMinor: string;
  taxMinor: string;
  totalSalesMinor: string;
  tipsMinor: string;
  refundsMinor: string;
  netTotalMinor: string;
  salesCount: number;
  voidedSalesCount: number;
  voidedSalesTotalMinor: string;
  paymentMethods: ReportPaymentMethod[];
  refundMethods: ReportPaymentMethod[];
  payIns: { count: number; totalMinor: string };
  payOuts: { count: number; totalMinor: string };
  cashMovements: ReportCashMovement[];
  bestSellers: ReportBestSeller[];
};

export type PosSalesReportPayload = {
  startDate: string;
  endDate: string;
  timezone: string;
  branchId: string | null;
  registerId: string | null;
  cashierUserId: string | null;
  pricesIncludeTax: boolean;
  currencyCount: number;
  currency: string | null;
  allowedBranchIds: string[];
  currencies: ReportCurrencyBlock[];
};

export type ReportContext = {
  timezone: string;
  currency: string | null;
  allBranches: boolean;
  allowedBranchIds: string[];
};

export type ReportBranchOption = { id: string; label: string };
export type ReportRegisterOption = {
  id: string;
  name: string;
  code: string;
  branchId: string | null;
};
export type ReportCashierOption = { id: string; name: string };

/** Context plus the filter lists, all produced by the same database function. */
export type ReportOptions = ReportContext & {
  branches: ReportBranchOption[];
  registers: ReportRegisterOption[];
  cashiers: ReportCashierOption[];
};

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function asText(value: unknown, max = 400): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : null;
}

function asMoney(value: unknown): string | null {
  return typeof value === "string" && MONEY_RE.test(value) ? value : null;
}

function asCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : typeof value === "string" && COUNT_RE.test(value)
      ? Number(value)
      : null;
}

function asCurrency(value: unknown): string | null {
  return typeof value === "string" && CURRENCY_RE.test(value) ? value : null;
}

function asNullableUuid(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && UUID_RE.test(value) ? value : undefined;
}

function asMethod(value: unknown): string | null {
  return typeof value === "string" && value.length >= 1 && value.length <= 40 ? value : null;
}

function parsePaymentMethods(value: unknown): ReportPaymentMethod[] | null {
  if (!Array.isArray(value)) return null;
  const out: ReportPaymentMethod[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (!row) return null;
    const method = asMethod(row.method);
    const count = asCount(row.count);
    const totalMinor = asMoney(row.total_minor);
    if (!method || count === null || !totalMinor) return null;
    out.push({ method, count, totalMinor });
  }
  return out;
}

function parseTotals(value: unknown): { count: number; totalMinor: string } | null {
  const row = asRecord(value);
  if (!row) return null;
  const count = asCount(row.count);
  const totalMinor = asMoney(row.total_minor);
  if (count === null || !totalMinor) return null;
  return { count, totalMinor };
}

function parseCashMovements(value: unknown): ReportCashMovement[] | null {
  if (!Array.isArray(value)) return null;
  const out: ReportCashMovement[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (!row) return null;
    const type = row.type === "pay_in" || row.type === "pay_out" ? row.type : null;
    const amountMinor = asMoney(row.amount_minor);
    const reason = asText(row.reason, 500);
    const createdAt = asText(row.created_at, 40);
    if (!type || !amountMinor || !reason || !createdAt) return null;
    out.push({ type, amountMinor, reason, createdAt });
  }
  return out;
}

function parseBestSellers(value: unknown): ReportBestSeller[] | null {
  if (!Array.isArray(value)) return null;
  const out: ReportBestSeller[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (!row) return null;
    const itemName = asText(row.item_name, 200);
    const quantity = typeof row.quantity === "string" && QUANTITY_RE.test(row.quantity)
      ? row.quantity
      : null;
    const netMinor = asMoney(row.net_minor);
    if (!itemName || !quantity || !netMinor) return null;
    out.push({ itemName, quantity, netMinor });
  }
  return out;
}

function parseCurrencyBlock(value: unknown): ReportCurrencyBlock | null {
  const row = asRecord(value);
  if (!row) return null;
  const currency = asCurrency(row.currency);
  const grossSalesMinor = asMoney(row.gross_sales_minor);
  const discountsMinor = asMoney(row.discounts_minor);
  const taxMinor = asMoney(row.tax_minor);
  const totalSalesMinor = asMoney(row.total_sales_minor);
  const tipsMinor = asMoney(row.tips_minor);
  const refundsMinor = asMoney(row.refunds_minor);
  const netTotalMinor = asMoney(row.net_total_minor);
  const salesCount = asCount(row.sales_count);
  const voidedSalesCount = asCount(row.voided_sales_count);
  const voidedSalesTotalMinor = asMoney(row.voided_sales_total_minor);
  const paymentMethods = parsePaymentMethods(row.payment_methods);
  const refundMethods = parsePaymentMethods(row.refund_methods);
  const payIns = parseTotals(row.pay_ins);
  const payOuts = parseTotals(row.pay_outs);
  const cashMovements = parseCashMovements(row.cash_movements);
  const bestSellers = parseBestSellers(row.best_sellers);
  if (
    !currency ||
    !grossSalesMinor ||
    !discountsMinor ||
    !taxMinor ||
    !totalSalesMinor ||
    !tipsMinor ||
    !refundsMinor ||
    !netTotalMinor ||
    salesCount === null ||
    voidedSalesCount === null ||
    !voidedSalesTotalMinor ||
    !paymentMethods ||
    !refundMethods ||
    !payIns ||
    !payOuts ||
    !cashMovements ||
    !bestSellers
  ) {
    return null;
  }
  return {
    currency,
    grossSalesMinor,
    discountsMinor,
    taxMinor,
    totalSalesMinor,
    tipsMinor,
    refundsMinor,
    netTotalMinor,
    salesCount,
    voidedSalesCount,
    voidedSalesTotalMinor,
    paymentMethods,
    refundMethods,
    payIns,
    payOuts,
    cashMovements,
    bestSellers,
  };
}

/**
 * Strict parse of the database function's jsonb. Unknown or inconsistent shapes
 * are rejected so the UI never renders invented zeroes.
 */
export function parseSalesReportPayload(data: unknown): PosSalesReportPayload | null {
  const row = asRecord(data);
  if (!row) return null;
  const startDate = asText(row.start_date, 10);
  const endDate = asText(row.end_date, 10);
  const timezone = asText(row.timezone, 100);
  const branchId = asNullableUuid(row.branch_id);
  const registerId = asNullableUuid(row.register_id);
  const cashierUserId = asNullableUuid(row.cashier_user_id);
  const pricesIncludeTax = row.prices_include_tax;
  const currencyCount = asCount(row.currency_count);
  const currency = row.currency === null ? null : asCurrency(row.currency);
  const allowedBranchIdsRaw = row.allowed_branch_ids;
  const currenciesRaw = row.currencies;

  if (
    !startDate ||
    !isReportDate(startDate) ||
    !endDate ||
    !isReportDate(endDate) ||
    !timezone ||
    !isValidIanaTimezone(timezone) ||
    branchId === undefined ||
    registerId === undefined ||
    cashierUserId === undefined ||
    typeof pricesIncludeTax !== "boolean" ||
    currencyCount === null ||
    currency === undefined ||
    !Array.isArray(allowedBranchIdsRaw) ||
    !Array.isArray(currenciesRaw)
  ) {
    return null;
  }

  const allowedBranchIds: string[] = [];
  for (const item of allowedBranchIdsRaw) {
    if (typeof item !== "string" || !UUID_RE.test(item)) return null;
    allowedBranchIds.push(item);
  }

  const currencies: ReportCurrencyBlock[] = [];
  for (const item of currenciesRaw) {
    const block = parseCurrencyBlock(item);
    if (!block) return null;
    currencies.push(block);
  }

  if (currencyCount !== currencies.length) return null;
  const single = currencyCount === 1 ? currencies[0].currency : null;
  if (currency !== single) return null;

  return {
    startDate,
    endDate,
    timezone,
    branchId,
    registerId,
    cashierUserId,
    pricesIncludeTax,
    currencyCount,
    currency,
    allowedBranchIds,
    currencies,
  };
}

export function parseReportContext(data: unknown): ReportContext | null {
  const row = asRecord(data);
  if (!row) return null;
  const timezone = asText(row.timezone, 100);
  const currency = row.currency === null ? null : asCurrency(row.currency);
  const allBranches = row.all_branches;
  const allowedRaw = row.allowed_branch_ids;
  if (
    !timezone ||
    !isValidIanaTimezone(timezone) ||
    currency === undefined ||
    typeof allBranches !== "boolean" ||
    !Array.isArray(allowedRaw)
  ) {
    return null;
  }
  const allowedBranchIds: string[] = [];
  for (const item of allowedRaw) {
    if (typeof item !== "string" || !UUID_RE.test(item)) return null;
    allowedBranchIds.push(item);
  }
  return { timezone, currency, allBranches, allowedBranchIds };
}

function asUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}

/**
 * Strict parse of the context function including its filter lists. Every id is
 * a UUID and every label is a non-empty bounded string; a malformed row rejects
 * the whole payload instead of rendering a half-built filter bar.
 */
export function parseReportOptions(data: unknown): ReportOptions | null {
  const base = parseReportContext(data);
  if (!base) return null;
  const row = asRecord(data);
  if (!row) return null;

  const branchesRaw = row.branches;
  const registersRaw = row.registers;
  const cashiersRaw = row.cashiers;
  if (
    !Array.isArray(branchesRaw) ||
    !Array.isArray(registersRaw) ||
    !Array.isArray(cashiersRaw)
  ) {
    return null;
  }

  const branches: ReportBranchOption[] = [];
  for (const item of branchesRaw) {
    const value = asRecord(item);
    if (!value) return null;
    const id = asUuid(value.id);
    const label = asText(value.label, 100);
    if (!id || !label) return null;
    branches.push({ id, label });
  }

  const registers: ReportRegisterOption[] = [];
  for (const item of registersRaw) {
    const value = asRecord(item);
    if (!value) return null;
    const id = asUuid(value.id);
    const name = asText(value.name, 100);
    const code = asText(value.code, 40);
    const branchId = value.branch_id === null ? null : asUuid(value.branch_id);
    if (!id || !name || !code || (branchId === null && value.branch_id !== null)) return null;
    registers.push({ id, name, code, branchId });
  }

  const cashiers: ReportCashierOption[] = [];
  const seen = new Set<string>();
  for (const item of cashiersRaw) {
    const value = asRecord(item);
    if (!value) return null;
    const id = asUuid(value.id);
    const name = asText(value.name, 120);
    if (!id || !name || seen.has(id)) return null;
    seen.add(id);
    cashiers.push({ id, name });
  }

  return { ...base, branches, registers, cashiers };
}

export type SalesReportFilterDraft = {
  startDate: string;
  endDate: string;
  branchId: string;
  registerId: string;
  cashierUserId: string;
};

export function isFilterDirty(
  applied: SalesReportFilterDraft,
  draft: SalesReportFilterDraft,
): boolean {
  return (
    applied.startDate !== draft.startDate ||
    applied.endDate !== draft.endDate ||
    applied.branchId !== draft.branchId ||
    applied.registerId !== draft.registerId ||
    applied.cashierUserId !== draft.cashierUserId
  );
}

export type SalesReportCsvLabels = {
  fileTitle: string;
  period: string;
  timezone: string;
  currency: string;
  gross: string;
  discounts: string;
  tax: string;
  total: string;
  tips: string;
  refunds: string;
  net: string;
  salesCount: string;
  voidedCount: string;
  voidedTotal: string;
  paymentMethods: string;
  method: string;
  count: string;
  amount: string;
  kind: string;
  payment: string;
  refund: string;
  cashMovements: string;
  type: string;
  reason: string;
  payIn: string;
  payOut: string;
  bestSellers: string;
  item: string;
  quantity: string;
  netAmount: string;
};

/**
 * CSV export with spreadsheet-formula protection. Every cell goes through
 * csvSafeCell (prefixes =, +, -, @, tab or CR cells with an apostrophe) before
 * quoting, so an item name such as "=SUM(A1)" is written as text.
 */
export function buildSalesReportCsv(
  report: PosSalesReportPayload,
  labels: SalesReportCsvLabels,
): string {
  const rows: unknown[][] = [];
  rows.push([labels.fileTitle]);
  rows.push([labels.period, report.startDate, report.endDate, labels.timezone, report.timezone]);
  rows.push([]);

  rows.push([
    labels.currency,
    labels.gross,
    labels.discounts,
    labels.tax,
    labels.total,
    labels.tips,
    labels.refunds,
    labels.net,
    labels.salesCount,
    labels.voidedCount,
    labels.voidedTotal,
  ]);
  for (const block of report.currencies) {
    rows.push([
      block.currency,
      block.grossSalesMinor,
      block.discountsMinor,
      block.taxMinor,
      block.totalSalesMinor,
      block.tipsMinor,
      block.refundsMinor,
      block.netTotalMinor,
      block.salesCount,
      block.voidedSalesCount,
      block.voidedSalesTotalMinor,
    ]);
  }

  rows.push([]);
  rows.push([labels.paymentMethods]);
  rows.push([labels.currency, labels.kind, labels.method, labels.count, labels.amount]);
  for (const block of report.currencies) {
    for (const method of block.paymentMethods) {
      rows.push([block.currency, labels.payment, method.method, method.count, method.totalMinor]);
    }
    for (const method of block.refundMethods) {
      rows.push([block.currency, labels.refund, method.method, method.count, method.totalMinor]);
    }
  }

  rows.push([]);
  rows.push([labels.cashMovements]);
  rows.push([labels.currency, labels.type, labels.count, labels.amount]);
  for (const block of report.currencies) {
    rows.push([block.currency, labels.payIn, block.payIns.count, block.payIns.totalMinor]);
    rows.push([block.currency, labels.payOut, block.payOuts.count, block.payOuts.totalMinor]);
  }

  rows.push([]);
  rows.push([labels.bestSellers]);
  rows.push([labels.currency, labels.item, labels.quantity, labels.netAmount]);
  for (const block of report.currencies) {
    for (const item of block.bestSellers) {
      rows.push([block.currency, item.itemName, item.quantity, item.netMinor]);
    }
  }

  return encodeCsv(rows);
}
