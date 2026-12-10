/**
 * lib/pos/receipt.ts
 *
 * Pure mapper for a POS sale receipt. No Supabase, no BigInt: money and
 * quantities stay TEXT end to end. Every field is validated by shape and the
 * mapper returns null rather than a partial receipt.
 */

export type PosReceiptItem = {
  kind: string;
  name: string;
  quantity: string;
  unitPriceMinor: string;
  discountMinor: string;
  grossMinor: string;
  netMinor: string;
  lineTotalMinor: string;
  taxMinor: string;
};

export type PosReceiptPayment = {
  method: string;
  amountMinor: string;
  tenderedMinor: string | null;
  changeMinor: string | null;
};

export type PosReceiptData = {
  saleId: string;
  receiptNumber: string;
  status: string;
  currency: string;
  soldAt: string;
  pricesIncludeTax: boolean;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  tipMinor: string;
  totalMinor: string;
  amountPaidMinor: string;
  changeDueMinor: string;
  items: PosReceiptItem[];
  payments: PosReceiptPayment[];
  businessName: string | null;
};

/** Money columns are non-negative bigints rendered as text by PostgREST. */
const MONEY_RE = /^\d{1,18}$/;
/** numeric(14,3): up to 11 integer digits and up to 3 fraction digits. */
const QUANTITY_RE = /^\d{1,11}(\.\d{1,3})?$/;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function pick(record: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(record, key)) return record[key];
  }
  return undefined;
}

function nonEmptyText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function moneyText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return MONEY_RE.test(value) ? value : null;
}

function optionalMoneyText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  const text = moneyText(value);
  return text === null ? undefined : text;
}

function mapItem(row: unknown): PosReceiptItem | null {
  const record = asRecord(row);
  if (!record) return null;

  const kind = nonEmptyText(pick(record, "kind", "item_kind"));
  const name = nonEmptyText(pick(record, "name", "name_snapshot"));
  const quantityRaw = pick(record, "quantity");
  const quantity = typeof quantityRaw === "string" && QUANTITY_RE.test(quantityRaw) ? quantityRaw : null;
  const unitPriceMinor = moneyText(pick(record, "unitPriceMinor", "unit_price_minor"));
  const discountMinor = moneyText(pick(record, "discountMinor", "discount_minor"));
  const lineTotalMinor = moneyText(pick(record, "lineTotalMinor", "line_total_minor"));
  const taxMinor = moneyText(pick(record, "taxMinor", "tax_minor"));
  const grossMinorRaw = pick(record, "grossMinor", "gross_minor");
  const grossMinor = moneyText(grossMinorRaw);
  const netMinorRaw = pick(record, "netMinor", "net_minor");
  const netMinor = moneyText(netMinorRaw);

  if (!kind || !name || !quantity || !unitPriceMinor || !discountMinor || !lineTotalMinor || !taxMinor) {
    return null;
  }

  // gross_minor/net_minor stored since migration 301. Fallback keeps old/partial rows readable.
  const resolvedNetMinor = netMinor ?? lineTotalMinor;
  const resolvedGrossMinor = grossMinor ?? resolvedNetMinor;

  return { kind, name, quantity, unitPriceMinor, discountMinor, grossMinor: resolvedGrossMinor, netMinor: resolvedNetMinor, lineTotalMinor, taxMinor };
}

function mapPayment(row: unknown): PosReceiptPayment | null {
  const record = asRecord(row);
  if (!record) return null;

  const method = nonEmptyText(pick(record, "method"));
  const amountMinor = moneyText(pick(record, "amountMinor", "amount_minor"));
  const tenderedMinor = optionalMoneyText(pick(record, "tenderedMinor", "tendered_minor"));
  const changeMinor = optionalMoneyText(pick(record, "changeMinor", "change_minor"));

  if (!method || !amountMinor) return null;
  if (tenderedMinor === undefined || changeMinor === undefined) return null;

  return { method, amountMinor, tenderedMinor, changeMinor };
}

export function mapReceiptData(
  sale: unknown,
  items: unknown,
  payments: unknown,
  businessName: string | null,
): PosReceiptData | null {
  const record = asRecord(sale);
  if (!record) return null;

  const saleId = nonEmptyText(pick(record, "saleId", "id"));
  const receiptNumber = nonEmptyText(pick(record, "receiptNumber", "receipt_number"));
  const status = nonEmptyText(pick(record, "status"));
  const currency = nonEmptyText(pick(record, "currency"));
  const soldAt = nonEmptyText(pick(record, "soldAt", "sold_at"));
  const pricesIncludeTaxRaw = pick(record, "pricesIncludeTax", "prices_include_tax");
  const pricesIncludeTax = typeof pricesIncludeTaxRaw === "boolean" ? pricesIncludeTaxRaw : null;
  const subtotalMinor = moneyText(pick(record, "subtotalMinor", "subtotal_minor"));
  const discountMinor = moneyText(pick(record, "discountMinor", "discount_minor"));
  const taxMinor = moneyText(pick(record, "taxMinor", "tax_minor"));
  const tipMinor = moneyText(pick(record, "tipMinor", "tip_minor"));
  const totalMinor = moneyText(pick(record, "totalMinor", "total_minor"));
  const amountPaidMinor = moneyText(pick(record, "amountPaidMinor", "amount_paid_minor"));
  const changeDueMinor = moneyText(pick(record, "changeDueMinor", "change_due_minor"));

  if (
    !saleId || !receiptNumber || !status || !currency || !soldAt || pricesIncludeTax === null ||
    !subtotalMinor || !discountMinor || !taxMinor || !tipMinor ||
    !totalMinor || !amountPaidMinor || !changeDueMinor
  ) {
    return null;
  }

  if (!Array.isArray(items) || items.length === 0) return null;
  if (!Array.isArray(payments)) return null;

  const mappedItems: PosReceiptItem[] = [];
  for (const row of items) {
    const item = mapItem(row);
    if (!item) return null;
    mappedItems.push(item);
  }

  const mappedPayments: PosReceiptPayment[] = [];
  for (const row of payments) {
    const payment = mapPayment(row);
    if (!payment) return null;
    mappedPayments.push(payment);
  }

  const trimmedName = typeof businessName === "string" ? businessName.trim() : "";
  const safeName = trimmedName.length > 0 ? trimmedName : null;

  return {
    saleId,
    receiptNumber,
    status,
    currency,
    soldAt,
    pricesIncludeTax,
    subtotalMinor,
    discountMinor,
    taxMinor,
    tipMinor,
    totalMinor,
    amountPaidMinor,
    changeDueMinor,
    items: mappedItems,
    payments: mappedPayments,
    businessName: safeName,
  };
}
