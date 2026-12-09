"use client";

/**
 * components/rental/StaffRentalReceiptPanel.tsx
 *
 * Staff-facing receipt for the booking detail page. The trigger button
 * opens the animated receipt printer dialog on screen; on tear the
 * existing 80mm print portal is used for the actual print.
 *
 * PRINTING IS UNCHANGED: a second, always-hidden-on-screen copy is still
 * portaled straight into <body> (`data-receipt-print-portal`), exactly as
 * before. @media print hides every other direct child of <body> and
 * resets this copy's ancestors to position:static/overflow:visible so it
 * reflows to a single 80mm page — see PRINT_STYLES, verbatim from the
 * previous version. Do not add any on-screen chrome to this hidden copy.
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { RentalReceipt } from "@/components/receipt/variants/RentalReceipt";
import { ReceiptPrinterDialog } from "@/components/receipt/ReceiptPrinterDialog";
import { useReceiptPrinterLabels } from "@/components/receipt/receiptPrinterLabels";
import { rentalReceiptContent } from "@/lib/rental/receipt-content";
import { formatMoney } from "@/lib/money";
import type { RentalReceiptData } from "@/lib/rental/receipt-data";

const RECEIPT_PAPER_WIDTH = "80mm";

/**
 * Print rules, unchanged from the previous version. Kept as one block so a
 * future diff makes it obvious nothing here was touched:
 * - print-only root: every other direct child of <body> is display:none
 *   (no visibility tricks, no blank paginated space).
 * - every ancestor of the receipt inside the portal is reset to
 *   position:static / overflow:visible / height:auto / max-height:none /
 *   transform:none.
 * - printer head, paper-feed zigzag, action buttons and the (now removed)
 *   close bar stay hidden.
 * - the receipt column is locked to 80mm, centred, break-inside: avoid.
 */
const PRINT_STYLES = `
  @media print {
    body > *:not([data-receipt-print-portal]) { display: none !important; }

    [data-receipt-print-portal],
    [data-receipt-scroll] {
      position: static !important;
      inset: auto !important;
      top: auto !important;
      right: auto !important;
      bottom: auto !important;
      left: auto !important;
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
      transform: none !important;
      background: none !important;
      padding: 0 !important;
      margin: 0 !important;
      display: block !important;
    }

    [data-receipt-feed] {
      position: static !important;
      overflow: visible !important;
      height: auto !important;
      max-height: none !important;
      transform: none !important;
    }

    [data-receipt-slot],
    [data-receipt-zigzag],
    [data-receipt-actions],
    [data-receipt-close-bar] {
      display: none !important;
    }

    [data-receipt-shadow] {
      filter: none !important;
    }

    [data-receipt-print-root] {
      width: ${RECEIPT_PAPER_WIDTH} !important;
      max-width: ${RECEIPT_PAPER_WIDTH} !important;
      margin: 0 auto !important;
      break-inside: avoid !important;
      page-break-inside: avoid !important;
      min-height: 0 !important;
    }

    [data-receipt-paper] {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
      min-height: 0 !important;
    }

    @page {
      size: ${RECEIPT_PAPER_WIDTH} auto;
      margin: 0;
    }
  }
`;

export function StaffRentalReceiptPanel({ data }: { data: RentalReceiptData }) {
  const labels = useReceiptPrinterLabels();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const handleTorn = () => {
    try {
      window.print();
    } catch {
      // ignore
    }
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-9 items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-50"
      >
        {labels.launcherButton}
      </button>

      <ReceiptPrinterDialog
        open={open}
        onClose={() => setOpen(false)}
        content={rentalReceiptContent(data, formatMoney)}
        onTear={() => {}}
        onTorn={handleTorn}
      />

      {/* Print-only copy: always display:none on screen, shown only by
          PRINT_STYLES during @media print. Unchanged in shape from the
          previous version — no Close/Print chrome, since it is never
          visible to click. Mounted whenever the client is mounted so
          window.print() always has content, even after the dialog closes. */}
      {mounted
        ? createPortal(
            <div data-receipt-print-portal="" style={{ display: "none" }}>
              <style>{PRINT_STYLES}</style>
              <div data-receipt-scroll="">
                <RentalReceipt
                  data={data}
                  animate={false}
                  soundDefaultEnabled={false}
                  downloadLabel="Print receipt"
                />
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
