import type {
  PosBranchOption,
  PosCatalog,
  PosCatalogItem,
  PosCloseShiftResult,
  PosLocationOption,
  PosOpenShiftResult,
  PosRegister,
  PosSaleResult,
  PosSaleSummary,
  PosShift,
} from "./types";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function pick(r: Record<string, unknown>, snake: string, camel: string): unknown {
  if (Object.prototype.hasOwnProperty.call(r, snake)) return r[snake];
  if (Object.prototype.hasOwnProperty.call(r, camel)) return r[camel];
  return undefined;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === "string") return value;
  return undefined;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function textMinor(v: unknown): string | null {
  if (typeof v === "string") {
    return /^-?\d+$/.test(v) ? v : null;
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v) || !Number.isSafeInteger(v)) return null;
    return String(v);
  }
  return null;
}

export function textQuantity(v: unknown): string | null {
  if (typeof v === "string") {
    return /^-?\d+(?:\.\d+)?$/.test(v) ? v : null;
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    // Avoid unsafe integer precision; allow finite numbers but represent as string.
    // Reject integers that are not safe to preserve exactness.
    if (Number.isInteger(v) && !Number.isSafeInteger(v)) return null;
    return String(v);
  }
  return null;
}

function nonEmptyString(value: unknown): string | null {
  const s = asString(value);
  if (s === null || s.length === 0) return null;
  return s;
}

function statusRegister(value: unknown): "active" | "archived" | null {
  return value === "active" || value === "archived" ? value : null;
}

function statusShift(value: unknown): "open" | "closed" | "force_closed" | null {
  return value === "open" || value === "closed" || value === "force_closed" ? value : null;
}

export function mapRegisterRow(row: unknown): PosRegister | null {
  const r = asRecord(row);
  if (!r) return null;
  const id = nonEmptyString(r.id);
  const businessId = nonEmptyString(pick(r, "business_id", "businessId"));
  const code = nonEmptyString(r.code);
  const name = nonEmptyString(r.name);
  const status = statusRegister(r.status);
  const createdAt = nonEmptyString(pick(r, "created_at", "createdAt"));
  const updatedAt = nonEmptyString(pick(r, "updated_at", "updatedAt"));
  const branchId = asNullableString(pick(r, "branch_id", "branchId"));
  const defaultLocationId = asNullableString(pick(r, "default_location_id", "defaultLocationId"));
  if (!id || !businessId || !code || !name || !status || !createdAt || !updatedAt) return null;
  if (branchId === undefined || defaultLocationId === undefined) return null;
  return { id, businessId, branchId, defaultLocationId, code, name, status, createdAt, updatedAt };
}

export function mapShiftRow(row: unknown): PosShift | null {
  const r = asRecord(row);
  if (!r) return null;
  const id = nonEmptyString(r.id);
  const businessId = nonEmptyString(pick(r, "business_id", "businessId"));
  const registerId = nonEmptyString(pick(r, "register_id", "registerId"));
  const cashierUserId = nonEmptyString(pick(r, "cashier_user_id", "cashierUserId"));
  const status = statusShift(r.status);
  const currency = nonEmptyString(r.currency);
  const openingFloatMinor = textMinor(pick(r, "opening_float_minor", "openingFloatMinor"));
  const openedAt = nonEmptyString(pick(r, "opened_at", "openedAt"));
  const branchId = asNullableString(pick(r, "branch_id", "branchId"));
  const staffMemberId = asNullableString(pick(r, "staff_member_id", "staffMemberId"));
  const closedAt = asNullableString(pick(r, "closed_at", "closedAt"));
  if (!id || !businessId || !registerId || !cashierUserId || !status || !currency || !openingFloatMinor || !openedAt) return null;
  if (branchId === undefined || staffMemberId === undefined || closedAt === undefined) return null;
  return {
    id,
    businessId,
    registerId,
    branchId,
    cashierUserId,
    staffMemberId,
    status,
    currency,
    openingFloatMinor,
    openedAt,
    closedAt,
  };
}

export function mapOpenShiftResult(row: unknown): PosOpenShiftResult | null {
  const r = asRecord(row);
  if (!r) return null;
  const id = nonEmptyString(r.id);
  const registerId = nonEmptyString(pick(r, "register_id", "registerId"));
  const status = nonEmptyString(r.status);
  const currency = nonEmptyString(r.currency);
  const openingFloatMinor = textMinor(pick(r, "opening_float_minor", "openingFloatMinor"));
  const openedAt = nonEmptyString(pick(r, "opened_at", "openedAt"));
  const replayed = asBoolean(r.replayed);
  if (!id || !registerId || !status || !currency || !openingFloatMinor || !openedAt || replayed === null) return null;
  return { id, registerId, status, currency, openingFloatMinor, openedAt, replayed };
}

export function mapCloseShiftResult(row: unknown, includeCashFigures: boolean): PosCloseShiftResult | null {
  const r = asRecord(row);
  if (!r) return null;
  const id = nonEmptyString(r.id);
  const status = nonEmptyString(r.status);
  const closedAt = nonEmptyString(pick(r, "closed_at", "closedAt"));
  const replayed = asBoolean(r.replayed);
  if (!id || !status || !closedAt || replayed === null) return null;
  const base: PosCloseShiftResult = { id, status, closedAt, replayed };
  if (!includeCashFigures) return base;
  const hasExpected = Object.prototype.hasOwnProperty.call(r, "expected_cash_minor") || Object.prototype.hasOwnProperty.call(r, "expectedCashMinor");
  const hasCounted = Object.prototype.hasOwnProperty.call(r, "counted_cash_minor") || Object.prototype.hasOwnProperty.call(r, "countedCashMinor");
  const hasDiff = Object.prototype.hasOwnProperty.call(r, "cash_difference_minor") || Object.prototype.hasOwnProperty.call(r, "cashDifferenceMinor");
  if (!hasExpected || !hasCounted || !hasDiff) return null;
  const expectedRaw = pick(r, "expected_cash_minor", "expectedCashMinor");
  const countedRaw = pick(r, "counted_cash_minor", "countedCashMinor");
  const diffRaw = pick(r, "cash_difference_minor", "cashDifferenceMinor");
  const expectedCashMinor = expectedRaw === null ? null : textMinor(expectedRaw);
  const countedCashMinor = countedRaw === null ? null : textMinor(countedRaw);
  const cashDifferenceMinor = diffRaw === null ? null : textMinor(diffRaw);
  if (expectedRaw !== null && expectedCashMinor === null) return null;
  if (countedRaw !== null && countedCashMinor === null) return null;
  if (diffRaw !== null && cashDifferenceMinor === null) return null;
  if (expectedCashMinor !== null) base.expectedCashMinor = expectedCashMinor;
  if (countedCashMinor !== null) base.countedCashMinor = countedCashMinor;
  if (cashDifferenceMinor !== null) base.cashDifferenceMinor = cashDifferenceMinor;
  return base;
}

export function mapSaleResult(row: unknown): PosSaleResult | null {
  const r = asRecord(row);
  if (!r) return null;
  const id = nonEmptyString(r.id);
  const receiptNumber = nonEmptyString(pick(r, "receipt_number", "receiptNumber"));
  const status = nonEmptyString(r.status);
  const currency = nonEmptyString(r.currency);
  const subtotalMinor = textMinor(pick(r, "subtotal_minor", "subtotalMinor"));
  const discountMinor = textMinor(pick(r, "discount_minor", "discountMinor"));
  const taxMinor = textMinor(pick(r, "tax_minor", "taxMinor"));
  const tipMinor = textMinor(pick(r, "tip_minor", "tipMinor"));
  const totalMinor = textMinor(pick(r, "total_minor", "totalMinor"));
  const amountPaidMinor = textMinor(pick(r, "amount_paid_minor", "amountPaidMinor"));
  const changeDueMinor = textMinor(pick(r, "change_due_minor", "changeDueMinor"));
  const soldAt = nonEmptyString(pick(r, "sold_at", "soldAt"));
  const replayed = asBoolean(r.replayed);
  const lineCountRaw = pick(r, "line_count", "lineCount");
  const lineCount = typeof lineCountRaw === "number" && Number.isInteger(lineCountRaw) && lineCountRaw >= 0 ? lineCountRaw : null;
  if (!id || !receiptNumber || !status || !currency || !subtotalMinor || !discountMinor || !taxMinor || !tipMinor || !totalMinor || !amountPaidMinor || !changeDueMinor || !soldAt || replayed === null || lineCount === null) {
    return null;
  }
  return {
    id,
    receiptNumber,
    status,
    currency,
    subtotalMinor,
    discountMinor,
    taxMinor,
    tipMinor,
    totalMinor,
    amountPaidMinor,
    changeDueMinor,
    lineCount,
    soldAt,
    replayed,
  };
}

export function mapSaleSummaryRow(row: unknown): PosSaleSummary | null {
  const r = asRecord(row);
  if (!r) return null;
  const id = nonEmptyString(r.id);
  const receiptNumber = nonEmptyString(pick(r, "receipt_number", "receiptNumber"));
  const status = nonEmptyString(r.status);
  const currency = nonEmptyString(r.currency);
  const subtotalMinor = textMinor(pick(r, "subtotal_minor", "subtotalMinor"));
  const discountMinor = textMinor(pick(r, "discount_minor", "discountMinor"));
  const taxMinor = textMinor(pick(r, "tax_minor", "taxMinor"));
  const totalMinor = textMinor(pick(r, "total_minor", "totalMinor"));
  const amountPaidMinor = textMinor(pick(r, "amount_paid_minor", "amountPaidMinor"));
  const changeDueMinor = textMinor(pick(r, "change_due_minor", "changeDueMinor"));
  const soldAt = nonEmptyString(pick(r, "sold_at", "soldAt"));
  if (!id || !receiptNumber || !status || !currency || !subtotalMinor || !discountMinor || !taxMinor || !totalMinor || !amountPaidMinor || !changeDueMinor || !soldAt) {
    return null;
  }
  return { id, receiptNumber, status, currency, subtotalMinor, discountMinor, taxMinor, totalMinor, amountPaidMinor, changeDueMinor, soldAt };
}

function mapCatalogItem(row: unknown): PosCatalogItem | null {
  const r = asRecord(row);
  if (!r) return null;
  const itemId = nonEmptyString(pick(r, "item_id", "itemId"));
  const name = nonEmptyString(r.name);
  const sku = asNullableString(pick(r, "sku", "sku"));
  const barcode = asNullableString(pick(r, "barcode", "barcode"));
  const unit = asNullableString(pick(r, "unit", "unit"));
  const priceOk = asBoolean(pick(r, "price_ok", "priceOk"));
  const onHand = textQuantity(pick(r, "on_hand", "onHand"));
  const priceMinorRaw = pick(r, "price_minor", "priceMinor");
  const priceMinor = priceMinorRaw === null || priceMinorRaw === undefined ? null : textMinor(priceMinorRaw);
  if (!itemId || !name || sku === undefined || barcode === undefined || unit === undefined || priceOk === null || onHand === null) return null;
  if (priceMinorRaw !== null && priceMinorRaw !== undefined && priceMinor === null) return null;
  return { itemId, name, sku, barcode, unit, priceOk, priceMinor: priceMinor ?? null, onHand };
}

export function mapCatalogResult(row: unknown): PosCatalog | null {
  const r = asRecord(row);
  if (!r) return null;
  const currency = nonEmptyString(r.currency);
  const exponent = textMinor(r.exponent);
  const locationIdRaw = pick(r, "location_id", "locationId");
  const locationId = locationIdRaw === null ? null : (typeof locationIdRaw === "string" ? locationIdRaw : undefined);
  const locationActive = asBoolean(pick(r, "location_active", "locationActive"));
  const hasMore = asBoolean(pick(r, "has_more", "hasMore"));
  const itemsRaw = r.items;
  if (!currency || exponent === null || locationId === undefined || locationActive === null || hasMore === null || !Array.isArray(itemsRaw)) return null;
  const items: PosCatalogItem[] = [];
  for (const item of itemsRaw) {
    const mapped = mapCatalogItem(item);
    if (!mapped) return null;
    items.push(mapped);
  }
  return { currency, exponent, locationId, locationActive, items, hasMore };
}

export function mapLocationOption(row: unknown): PosLocationOption | null {
  const r = asRecord(row);
  if (!r) return null;
  const id = nonEmptyString(r.id);
  const name = nonEmptyString(r.name);
  const branchId = asNullableString(pick(r, "branch_id", "branchId"));
  const isDefault = asBoolean(pick(r, "is_default", "isDefault"));
  if (!id || !name || branchId === undefined || isDefault === null) return null;
  return { id, name, branchId, isDefault };
}

export function mapBranchOption(row: unknown): PosBranchOption | null {
  const r = asRecord(row);
  if (!r) return null;
  const id = nonEmptyString(r.id);
  const label = nonEmptyString(r.label);
  if (!id || !label) return null;
  return { id, label };
}
