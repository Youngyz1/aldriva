"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { PrintedReceipt } from "@/components/receipt/PrintedReceipt";
import type { PosReceiptView } from "@/lib/pos/receipt-view";
import { POS_RECEIPT_PRINT_STYLES } from "./posReceiptPrintStyles";

type Props = {
  view: PosReceiptView;
};

/**
 * Hidden 80mm print portal for a POS receipt. Copied from PosReceiptPanel's
 * portal (which stays untouched) so the animated printer can print the same
 * receipt via window.print().
 */
export function PosReceiptPrintPortal({ view }: Props) {
  const t = useTranslations("Pos");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const receipt = (
    <PrintedReceipt
      typeLabel={view.typeLabel}
      name={view.name}
      status={view.statusLabel ? { label: view.statusLabel } : null}
      items={view.items}
      rows={view.rows}
      total={view.total}
      code={{ kind: "none", reference: view.reference }}
      animate={false}
      soundDefaultEnabled={false}
      downloadLabel={t("receiptPrint")}
      onDownload={() => window.print()}
    />
  );

  if (!mounted) return null;

  return createPortal(
    <div data-receipt-print-portal="" style={{ display: "none" }}>
      <style>{POS_RECEIPT_PRINT_STYLES}</style>
      <div data-receipt-scroll="">{receipt}</div>
    </div>,
    document.body,
  );
}
