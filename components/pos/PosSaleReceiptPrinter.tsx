"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { getPosSaleReceipt } from "@/lib/actions/pos-sales";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { buildPosReceiptView } from "@/lib/pos/receipt-view";
import { posReceiptContent } from "@/lib/pos/receipt-content";
import type { PosReceiptData } from "@/lib/pos/receipt";
import { AnimatedReceiptPrinter } from "@/components/receipt/AnimatedReceiptPrinter";
import { useReceiptPrinterLabels } from "@/components/receipt/receiptPrinterLabels";
import { Button } from "@/components/ui/button";
import { usePosReceiptLabels } from "@/components/pos/posReceiptLabels";
import { PosReceiptPrintPortal } from "@/components/pos/PosReceiptPrintPortal";

type Props = {
  businessId: string;
  saleId: string;
  onDone?: () => void;
};

export function PosSaleReceiptPrinter({ businessId, saleId, onDone }: Props) {
  const t = useTranslations("Pos");
  const receiptLabels = usePosReceiptLabels();
  const printerLabels = useReceiptPrinterLabels();

  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [data, setData] = useState<PosReceiptData | null>(null);
  const [nonce, setNonce] = useState(0);
  const printCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (printCleanupRef.current) {
        printCleanupRef.current();
        printCleanupRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let ignore = false;
    setStatus("loading");
    setData(null);

    void (async () => {
      try {
        const res = await getPosSaleReceipt({ businessId, saleId });
        if (ignore) return;
        if (!res.success) {
          toPosErrorMessageKey(res.messageKey);
          setStatus("error");
          return;
        }
        setData(res.data);
        setStatus("ready");
      } catch {
        if (ignore) return;
        toPosErrorMessageKey("generic_error");
        setStatus("error");
      }
    })();

    return () => {
      ignore = true;
    };
  }, [businessId, saleId, nonce]);

  if (status === "loading") {
    return <p className="text-sm text-zinc-500">{t("saleReceiptLoading")}</p>;
  }

  const view = data ? buildPosReceiptView(data, receiptLabels) : null;

  if (status === "error" || !view) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-zinc-700" role="alert">
          {t("saleReceiptLoadError")}
        </p>
        <Button type="button" variant="outline" className="h-12" onClick={() => setNonce((n) => n + 1)}>
          {t("saleReceiptRetry")}
        </Button>
      </div>
    );
  }

  const content = posReceiptContent(view);

  return (
    <div className="space-y-3">
      <AnimatedReceiptPrinter
        content={content}
        labels={printerLabels}
        onTear={() => {}}
        onTorn={() => {
          if (printCleanupRef.current) {
            printCleanupRef.current();
            printCleanupRef.current = null;
          }

          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.removeEventListener("afterprint", finish);
            window.clearTimeout(fallback);
            printCleanupRef.current = null;
            try {
              onDone?.();
            } catch {
              // ignore callback errors
            }
          };
          const fallback = window.setTimeout(finish, 3000);
          window.addEventListener("afterprint", finish, { once: true });
          printCleanupRef.current = () => {
            if (settled) return;
            settled = true;
            window.removeEventListener("afterprint", finish);
            window.clearTimeout(fallback);
          };

          try {
            window.print();
          } catch {
            // ignore print errors
          }
        }}
      />
      <PosReceiptPrintPortal view={view} />
    </div>
  );
}
