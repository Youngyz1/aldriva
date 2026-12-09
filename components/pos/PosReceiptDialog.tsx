"use client";

import { IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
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
        className="z-[100] top-[6dvh] translate-y-0 w-[min(88vw,300px)] max-w-none max-h-[92dvh] overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden bg-transparent shadow-none border-0 p-0 gap-3 rounded-none"
        overlayClassName="z-[100] bg-black/50"
      >
        <DialogTitle className="sr-only">{labels.dockTitle}</DialogTitle>

        <div className="relative">
          <button
            type="button"
            className="absolute right-1 top-1 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-900 shadow-sm before:absolute before:-inset-1 before:content-['']"
            onClick={onClose}
            aria-label={labels.close}
          >
            <IconX size={18} aria-hidden="true" />
          </button>

          <div className="[&_[aria-live=polite]]:!text-white [&_[aria-live=polite]]:rounded-full [&_[aria-live=polite]]:bg-black/60 [&_[aria-live=polite]]:px-3 [&_[aria-live=polite]]:py-1">
            <PosSaleReceiptPrinter businessId={businessId} saleId={saleId} onDone={onClose} />
          </div>
        </div>

        {changeDue ? (
          <div className="mx-auto mt-2 w-fit rounded-full bg-white/90 px-4 py-2 text-sm">
            <span className="font-semibold text-zinc-900">{t("saleChangeDue")}</span>{" "}
            <span className="font-semibold text-zinc-900">{changeDue}</span>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

