"use client";

import { useTranslations } from "next-intl";
import type { PosReceiptLabels } from "@/lib/pos/receipt-view";

/**
 * POS receipt labels from the Pos i18n namespace. Mirrors the labels() mapping
 * in PosRecentSales (kept there unchanged) so the success printer can build the
 * same receipt view.
 */
export function usePosReceiptLabels(): PosReceiptLabels {
  const t = useTranslations("Pos");
  return {
    fallbackName: t("receiptTitle"),
    typeLabel: t("receiptTitle"),
    notCompleted: t("receiptNotCompleted"),
    refunded: t("receiptRefunded"),
    partiallyRefunded: t("receiptPartiallyRefunded"),
    date: t("receiptRowDate"),
    payment: t("receiptRowPayment"),
    subtotal: t("cartSubtotal"),
    discount: t("adjDiscountLabel"),
    tax: t("cartTaxPlain"),
    taxIncluded: t("cartTaxIncludedPlain"),
    tip: t("receiptRowTip"),
    received: t("payTenderedLabel"),
    changeDue: t("saleChangeDue"),
    total: t("cartTotal"),
    methodCash: t("receiptMethodCash"),
    methodCard: t("receiptMethodCard"),
    methodOther: t("receiptMethodOther"),
  };
}
