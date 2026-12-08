"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { useReceiptPrinterLabels } from "@/components/receipt/receiptPrinterLabels";
import { PosSaleReceiptPrinter } from "@/components/pos/PosSaleReceiptPrinter";

type Props = {
  businessId: string;
  saleId: string;
  open: boolean;
  onClose: () => void;
  changeDue?: string | null;
};

export function PosReceiptDialog({ businessId, saleId, open, onClose, changeDue }: Props) {
  const t = useTranslations("Pos");
  const labels = useReceiptPrinterLabels();

  if (!open) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="z-[100] w-full max-w-[480px] max-h-[92dvh] overflow-y-auto rounded-2xl border-0 bg-[#f4f1eb] p-4 gap-4"
        overlayClassName="z-[100] bg-black/50"
      >
        <div className="flex items-start justify-between gap-3">
          <DialogTitle className="text-base font-semibold text-zinc-900">
            {labels.dockTitle}
          </DialogTitle>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 min-w-11 shrink-0"
            onClick={onClose}
            aria-label={labels.close}
          >
            {labels.close}
          </Button>
        </div>

        {changeDue ? (
          <div className="flex items-center justify-between gap-3 border-t border-zinc-200 pt-3 text-sm">
            <span className="text-base font-semibold text-zinc-900">{t("saleChangeDue")}</span>
            <span className="text-base font-semibold text-zinc-900">{changeDue}</span>
          </div>
        ) : null}

        <PosSaleReceiptPrinter businessId={businessId} saleId={saleId} onDone={onClose} />
      </DialogContent>
    </Dialog>
  );
}
