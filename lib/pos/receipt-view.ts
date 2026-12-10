/**
 * lib/pos/receipt-view.ts
 *
 * Pure presentation builder for the POS receipt. All money formatting goes
 * through the canonical helpers (BigInt stays inside lib/pos); nothing here
 * touches React, the DOM or the locale.
 */

import { formatMinorForDisplay } from "./open-shift-input.ts";
import { receivedMinor } from "./sale-summary.ts";
import type { PosReceiptData, PosReceiptPayment } from "./receipt.ts";

export type PosReceiptLabels = {
  fallbackName: string;
  typeLabel: string;
  notCompleted: string;
  refunded: string;
  partiallyRefunded: string;
  date: string;
  payment: string;
  subtotal: string;
  discount: string;
  tax: string;
  taxIncluded: string;
  tip: string;
  received: string;
  changeDue: string;
  total: string;
  methodCash: string;
  methodCard: string;
  methodOther: string;
};

export type PosReceiptView = {
  typeLabel: string;
  name: string;
  statusLabel: string | null;
  items: { name: string; amount: string }[];
  rows: { label: string; value: string; mono?: boolean }[];
  total: { label: string; value: string };
  reference: string;
};

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

/** "YYYY-MM-DD HH:MM UTC" from the UTC fields. No locale formatting. */
export function formatReceiptDate(iso: string): string | null {
  const date = new Date(iso);
  const time = date.getTime();
  if (!Number.isFinite(time)) return null;
  const year = date.getUTCFullYear();
  const month = pad2(date.getUTCMonth() + 1);
  const day = pad2(date.getUTCDate());
  const hours = pad2(date.getUTCHours());
  const minutes = pad2(date.getUTCMinutes());
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

/** numeric(14,3) text -> compact quantity: "1.500" -> "1.5", "2.000" -> "2". */
export function formatReceiptQuantity(quantity: string): string {
  if (!/^\d{1,11}(\.\d{1,3})?$/.test(quantity)) return quantity;
  const dot = quantity.indexOf(".");
  if (dot === -1) return quantity;
  const whole = quantity.slice(0, dot);
  const fraction = quantity.slice(dot + 1).replace(/0+$/, "");
  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
}

function methodLabel(payment: PosReceiptPayment, labels: PosReceiptLabels): string {
  if (payment.method === "cash") return labels.methodCash;
  if (payment.method.startsWith("card")) return labels.methodCard;
  return labels.methodOther;
}

export function buildPosReceiptView(data: PosReceiptData, labels: PosReceiptLabels): PosReceiptView {
  function money(minor: string): string {
    return formatMinorForDisplay(minor, data.currency) ?? `${minor} ${data.currency}`;
  }

  const items = data.items.map((item) => ({
    name: formatReceiptQuantity(item.quantity) === "1"
      ? item.name
      : `${formatReceiptQuantity(item.quantity)} \u00d7 ${item.name}`,
    // net_minor is the line amount before sale-level additions: pre-tax for exclusive,
    // tax-inclusive for inclusive. This keeps lines + discount/tax/total visibly additive.
    amount: money(item.netMinor),
  }));

  const rows: PosReceiptView["rows"] = [];

  const dateText = formatReceiptDate(data.soldAt);
  if (dateText !== null) {
    rows.push({ label: labels.date, value: dateText });
  }

  rows.push({ label: labels.subtotal, value: money(data.subtotalMinor), mono: true });

  if (data.discountMinor !== "0") {
    rows.push({ label: labels.discount, value: money(data.discountMinor), mono: true });
  }

  rows.push({
    label: data.pricesIncludeTax ? labels.taxIncluded : labels.tax,
    value: money(data.taxMinor),
    mono: true,
  });

  if (data.tipMinor !== "0") {
    rows.push({ label: labels.tip, value: money(data.tipMinor), mono: true });
  }

  // A completed sale always carries at least one payment row; an empty list
  // omits the row rather than printing a blank line.
  if (data.payments.length > 0) {
    rows.push({
      label: labels.payment,
      value: data.payments.map((payment) => methodLabel(payment, labels)).join(", "),
    });
  }

  const firstPayment = data.payments.length > 0 ? data.payments[0] : null;
  if (firstPayment !== null && firstPayment.method === "cash") {
    rows.push({
      label: labels.received,
      value: money(receivedMinor(data.amountPaidMinor, data.changeDueMinor) ?? data.amountPaidMinor),
      mono: true,
    });
    rows.push({ label: labels.changeDue, value: money(data.changeDueMinor), mono: true });
  }

  const statusLabel =
    data.status === "completed" ? null
    : data.status === "refunded" ? labels.refunded
    : data.status === "partially_refunded" ? labels.partiallyRefunded
    : labels.notCompleted;

  return {
    typeLabel: labels.typeLabel,
    name: data.businessName ?? labels.fallbackName,
    statusLabel,
    items,
    rows,
    total: { label: labels.total, value: money(data.totalMinor) },
    reference: data.receiptNumber,
  };
}
