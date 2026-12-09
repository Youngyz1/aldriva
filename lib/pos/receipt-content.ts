import type { ReceiptContent } from "@/lib/rental/receipt-content";
import type { PosReceiptView } from "@/lib/pos/receipt-view";

/**
 * Pure mapper from a formatted POS receipt view to the generic ReceiptContent
 * shape consumed by AnimatedReceiptPrinter. No React, no Intl, no money
 * formatting: all values arrive already formatted in the view.
 */
export function posReceiptContent(view: PosReceiptView): ReceiptContent {
  return {
    typeLabel: view.typeLabel,
    name: view.name,
    subtitle: null,
    status: view.statusLabel ? { label: view.statusLabel } : null,
    items: view.items.map((item) => ({ name: item.name, amount: item.amount })),
    rows: view.rows.map((row) => ({
      label: row.label,
      value: row.value,
      ...(row.mono ? { mono: true } : {}),
    })),
    total: view.total,
    note: null,
    reference: view.reference,
    scanCode: null,
  };
}
