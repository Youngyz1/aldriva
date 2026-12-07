"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { PrintedReceipt } from "@/components/receipt/PrintedReceipt";
import type { PosReceiptView } from "@/lib/pos/receipt-view";
import { POS_RECEIPT_PRINT_STYLES } from "./posReceiptPrintStyles";

type Props = {
  view: PosReceiptView;
  printLabel: string;
  closeLabel: string;
  onClose: () => void;
};

/**
 * Inline (never a fixed overlay) receipt panel. The visible copy uses the
 * shared PrintedReceipt with its own print button; a second hidden copy is
 * portaled into <body> for @media print, mirroring the rental panel.
 */
export function PosReceiptPanel({ view, printLabel, closeLabel, onClose }: Props) {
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
      downloadLabel={printLabel}
      onDownload={() => window.print()}
    />
  );

  return (
    <div className="space-y-3 border-t border-zinc-200 pt-4" data-pos-receipt-panel="">
      <div className="mx-auto w-full max-w-[400px]">{receipt}</div>

      <Button type="button" variant="outline" className="h-12 w-full" onClick={onClose}>
        {closeLabel}
      </Button>

      {mounted
        ? createPortal(
            <div data-receipt-print-portal="" style={{ display: "none" }}>
              <style>{POS_RECEIPT_PRINT_STYLES}</style>
              <div data-receipt-scroll="">{receipt}</div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
