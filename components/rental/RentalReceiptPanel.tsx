"use client";

import { useEffect, useRef, useState } from "react";
import { formatMoney } from "@/lib/money";
import { rentalReceiptContent } from "@/lib/rental/receipt-content";
import { ReceiptPrinterDialog } from "@/components/receipt/ReceiptPrinterDialog";
import { downloadReceiptPdf } from "@/components/receipt/downloadReceiptPdf";
import { useReceiptPrinterLabels } from "@/components/receipt/receiptPrinterLabels";

type DownloadState = "idle" | "downloading" | "failed";

export function RentalReceiptPanel({
  data,
  token,
  businessSlug,
}: {
  data: any;
  token: string;
  businessSlug?: string | null;
}) {
  void businessSlug;
  const labels = useReceiptPrinterLabels();
  const [open, setOpen] = useState(false);
  const [download, setDownload] = useState<DownloadState>("idle");
  const mountedRef = useRef(true);
  const downloadResultRef = useRef<"idle" | "pending" | "ok" | "failed">("idle");
  const tornRef = useRef(false);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const close = () => {
    setOpen(false);
    setDownload("idle");
    downloadResultRef.current = "idle";
    tornRef.current = false;
  };

  const handleTear = () => {
    setDownload("downloading");
    downloadResultRef.current = "pending";
    tornRef.current = false;
    void downloadReceiptPdf("/api/rentals/receipt/" + encodeURIComponent(token)).then((ok) => {
      if (!mountedRef.current) return;
      downloadResultRef.current = ok ? "ok" : "failed";
      setDownload(ok ? "idle" : "failed");
      if (ok && tornRef.current) {
        close();
      }
    });
  };

  const handleTorn = () => {
    tornRef.current = true;
    if (downloadResultRef.current === "ok") {
      close();
    }
  };

  return (
    <section className="space-y-3">
      <button
        type="button"
        onClick={() => {
          setDownload("idle");
          downloadResultRef.current = "idle";
          tornRef.current = false;
          setOpen(true);
        }}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-5 text-sm font-black text-zinc-800 transition-colors hover:bg-zinc-50"
      >
        {labels.launcherButton}
      </button>

      <ReceiptPrinterDialog
        open={open}
        onClose={close}
        content={rentalReceiptContent(data, formatMoney)}
        onTear={handleTear}
        onTorn={handleTorn}
        footer={
          download === "downloading" ? (
            <div className="mx-auto w-fit rounded-full bg-white/90 px-4 py-2 text-sm" role="status">
              {labels.downloading}
            </div>
          ) : download === "failed" ? (
            <div className="mx-auto w-fit rounded-full bg-white/90 px-4 py-2 text-sm" role="alert">
              {labels.downloadFailed}
            </div>
          ) : null
        }
      />
    </section>
  );
}
