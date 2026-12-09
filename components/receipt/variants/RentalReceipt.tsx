"use client";

import { formatMoney } from "@/lib/money";
import type { RentalReceiptData } from "@/lib/rental/receipt-data";
import { rentalReceiptContent } from "@/lib/rental/receipt-content";
import { PrintedReceipt } from "../PrintedReceipt";

export type RentalReceiptProps = {
  data: RentalReceiptData;
  animate?: boolean;
  onDownload?: () => void;
  downloadLabel?: string;
  soundDefaultEnabled?: boolean;
};

/**
 * Rental payment layout. The booking number is only printed as a short
 * human-readable reference — it is never encoded in a QR or barcode.
 */
export function RentalReceipt({
  data,
  animate = false,
  onDownload,
  downloadLabel = "Print receipt",
  soundDefaultEnabled = false,
}: RentalReceiptProps) {
  const content = rentalReceiptContent(data, formatMoney);

  return (
    <PrintedReceipt
      typeLabel={content.typeLabel}
      name={content.name}
      rows={content.rows}
      total={content.total}
      status={content.status}
      code={{ kind: "none", reference: content.reference }}
      note={content.note}
      animate={animate}
      soundDefaultEnabled={soundDefaultEnabled}
      downloadLabel={downloadLabel}
      onDownload={onDownload}
    />
  );
}
