"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { receivedMinor } from "@/lib/pos/sale-summary";
import type { PosSaleResult } from "@/lib/pos/types";

type Props = {
  result: PosSaleResult;
  onNewSale: () => void;
};

function money(minor: string, currency: string): string {
  return formatMinorForDisplay(minor, currency) ?? `${minor} ${currency}`;
}

export function PosSaleSuccess({ result, onNewSale }: Props) {
  const t = useTranslations("Pos");

  return (
    <section className="space-y-4 border-t border-zinc-200 pt-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-zinc-900">{t("saleSuccessTitle")}</h2>
        <p className="text-sm text-zinc-700">{t("saleReceiptNumber", { number: result.receiptNumber })}</p>
      </div>

      {result.replayed ? (
        <p className="text-sm text-amber-700" role="status">{t("saleReplayed")}</p>
      ) : null}

      <div className="space-y-2 text-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="text-zinc-600">{t("cartSubtotal")}</span>
          <span className="text-zinc-900">{money(result.subtotalMinor, result.currency)}</span>
        </div>
        {result.discountMinor !== "0" ? (
          <div className="flex items-center justify-between gap-3">
            <span className="text-zinc-600">{t("adjDiscountLabel")}</span>
            <span className="text-zinc-900">{money(result.discountMinor, result.currency)}</span>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <span className="text-zinc-600">{t("cartTaxPlain")}</span>
          <span className="text-zinc-900">{money(result.taxMinor, result.currency)}</span>
        </div>
        <div className="flex items-center justify-between gap-3 font-semibold">
          <span className="text-zinc-900">{t("cartTotal")}</span>
          <span className="text-zinc-900">{money(result.totalMinor, result.currency)}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-zinc-600">{t("payTenderedLabel")}</span>
          <span className="text-zinc-900">{money(receivedMinor(result.amountPaidMinor, result.changeDueMinor) ?? result.amountPaidMinor, result.currency)}</span>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-zinc-200 pt-2">
          <span className="text-base font-semibold text-zinc-900">{t("saleChangeDue")}</span>
          <span className="text-base font-semibold text-zinc-900">{money(result.changeDueMinor, result.currency)}</span>
        </div>
      </div>

      <Button type="button" className="h-12 w-full" onClick={onNewSale}>
        {t("saleNewSale")}
      </Button>
    </section>
  );
}
