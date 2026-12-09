"use client";

import type { ReactNode } from "react";
import { IconX } from "@tabler/icons-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { AnimatedReceiptPrinter } from "./AnimatedReceiptPrinter";
import { useReceiptPrinterLabels } from "./receiptPrinterLabels";
import type { ReceiptContent } from "@/lib/rental/receipt-content";

type Props = {
  open: boolean;
  onClose: () => void;
  content: ReceiptContent;
  onTear?: () => void;
  onTorn?: () => void;
  footer?: ReactNode;
};

export function ReceiptPrinterDialog({ open, onClose, content, onTear, onTorn, footer }: Props) {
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

          <div className="[&_[aria-live=polite]]:!text-white">
            <AnimatedReceiptPrinter
              content={content}
              labels={labels}
              onTear={() => onTear?.()}
              onTorn={() => onTorn?.()}
            />
          </div>
        </div>

        {footer ?? null}
      </DialogContent>
    </Dialog>
  );
}
