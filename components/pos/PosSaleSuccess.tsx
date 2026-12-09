"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import type { PosSaleResult } from "@/lib/pos/types";
import { useReceiptPrinterLabels } from "@/components/receipt/receiptPrinterLabels";
import { PosReceiptDialog } from "@/components/pos/PosReceiptDialog";

type Props = {
  result: PosSaleResult;
  businessId: string;
  onNewSale: () => void;
};

function money(minor: string, currency: string): string {
  return formatMinorForDisplay(minor, currency) ?? `${minor} ${currency}`;
}

export function PosSaleSuccess({ result, businessId, onNewSale }: Props) {
  const t = useTranslations("Pos");
  const labels = useReceiptPrinterLabels();
  const [receiptOpen, setReceiptOpen] = useState(true);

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
        <div className="flex items-center justify-between gap-3 border-t border-zinc-200 pt-2">
          <span className="text-base font-semibold text-zinc-900">{t("saleChangeDue")}</span>
          <span className="text-base font-semibold text-zinc-900">{money(result.changeDueMinor, result.currency)}</span>
        </div>
      </div>

      <Button
        type="button"
        variant="outline"
        className="h-12 w-full"
        onClick={() => setReceiptOpen(true)}
      >
        {labels.launcherButton}
      </Button>

      <Button type="button" className="h-12 w-full" onClick={onNewSale}>
        {t("saleNewSale")}
      </Button>

      <PosReceiptDialog
        businessId={businessId}
        saleId={result.id}
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        changeDue={money(result.changeDueMinor, result.currency)}
      />
    </section>
  );
}
