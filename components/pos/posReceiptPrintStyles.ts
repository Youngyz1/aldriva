/**
 * components/pos/posReceiptPrintStyles.ts
 *
 * Verbatim copy of the @media print block in
 * components/rental/StaffRentalReceiptPanel.tsx (PRINT_STYLES). The rental
 * component stays untouched; POS receipts get their own copy of the same
 * 80mm rules and the same portal attribute name.
 */

export const POS_RECEIPT_PAPER_WIDTH = "80mm";

export const POS_RECEIPT_PRINT_STYLES = `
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
      width: ${POS_RECEIPT_PAPER_WIDTH} !important;
      max-width: ${POS_RECEIPT_PAPER_WIDTH} !important;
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
      size: ${POS_RECEIPT_PAPER_WIDTH} auto;
      margin: 0;
    }
  }
`;
