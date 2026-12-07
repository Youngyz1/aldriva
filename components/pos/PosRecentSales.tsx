"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { getPosSaleReceipt, listPosSalesForShift } from "@/lib/actions/pos-sales";
import type { PosSaleSummary } from "@/lib/pos/types";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import {
  buildPosReceiptView,
  formatReceiptDate,
  type PosReceiptLabels,
  type PosReceiptView,
} from "@/lib/pos/receipt-view";
import { PosReceiptPanel } from "@/components/pos/PosReceiptPanel";

type Props = {
  businessId: string;
  shiftId: string;
  refreshToken: number;
};

/**
 * Collapsed "Recent sales" list for the current shift. Opening it (or a new
 * sale while it is open) reloads the last 20 sales; each row can open the
 * receipt inline below the list.
 */
export function PosRecentSales({ businessId, shiftId, refreshToken }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [sales, setSales] = useState<PosSaleSummary[]>([]);
  const [receiptLoadingId, setReceiptLoadingId] = useState<string | null>(null);
  const [receiptView, setReceiptView] = useState<PosReceiptView | null>(null);
  const [receiptErrorKey, setReceiptErrorKey] = useState<string | null>(null);

  const requestSeq = useRef(0);
  const receiptBusyRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setErrorKey(null);
    void (async () => {
      try {
        const res = await listPosSalesForShift({ businessId, shiftId, limit: 20 });
        if (seq !== requestSeq.current) return;
        if (!res.success) {
          setErrorKey(toPosErrorMessageKey(res.messageKey));
          setSales([]);
          return;
        }
        setSales(res.data);
      } catch {
        if (seq !== requestSeq.current) return;
        setErrorKey(toPosErrorMessageKey("generic_error"));
        setSales([]);
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    })();
  }, [open, refreshToken, businessId, shiftId]);

  function labels(): PosReceiptLabels {
    return {
      fallbackName: t("receiptTitle"),
      typeLabel: t("receiptTitle"),
      notCompleted: t("receiptNotCompleted"),
      date: t("receiptRowDate"),
      payment: t("receiptRowPayment"),
      subtotal: t("cartSubtotal"),
      discount: t("adjDiscountLabel"),
      tax: t("cartTaxPlain"),
      tip: t("receiptRowTip"),
      received: t("payTenderedLabel"),
      changeDue: t("saleChangeDue"),
      total: t("cartTotal"),
      methodCash: t("receiptMethodCash"),
      methodCard: t("receiptMethodCard"),
      methodOther: t("receiptMethodOther"),
    };
  }

  async function loadSales() {
    const seq = ++requestSeq.current;
    setLoading(true);
    setErrorKey(null);
    try {
      const res = await listPosSalesForShift({ businessId, shiftId, limit: 20 });
      if (seq !== requestSeq.current) return;
      if (!res.success) {
        setErrorKey(toPosErrorMessageKey(res.messageKey));
        setSales([]);
        return;
      }
      setSales(res.data);
    } catch {
      if (seq !== requestSeq.current) return;
      setErrorKey(toPosErrorMessageKey("generic_error"));
      setSales([]);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  async function openReceipt(saleId: string) {
    if (receiptBusyRef.current) return;
    receiptBusyRef.current = true;
    setReceiptLoadingId(saleId);
    setReceiptErrorKey(null);
    setReceiptView(null);
    try {
      const res = await getPosSaleReceipt({ businessId, saleId });
      if (!res.success) {
        setReceiptErrorKey(toPosErrorMessageKey(res.messageKey));
        return;
      }
      setReceiptView(buildPosReceiptView(res.data, labels()));
    } catch {
      setReceiptErrorKey(toPosErrorMessageKey("generic_error"));
    } finally {
      receiptBusyRef.current = false;
      setReceiptLoadingId(null);
    }
  }

  return (
    <section className="space-y-4">
      <h2 className="text-base font-semibold text-zinc-900">{t("recentSalesTitle")}</h2>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="h-12"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? t("recentSalesHide") : t("recentSalesShow")}
        </Button>
        {open ? (
          <Button
            type="button"
            variant="ghost"
            className="h-12"
            onClick={() => void loadSales()}
            disabled={loading}
          >
            {t("recentSalesRefresh")}
          </Button>
        ) : null}
      </div>

      {open ? (
        <>
          {errorKey ? (
            <p className="text-sm text-red-600" role="alert">{te(errorKey as any)}</p>
          ) : null}
          {receiptErrorKey ? (
            <p className="text-sm text-red-600" role="alert">{te(receiptErrorKey as any)}</p>
          ) : null}

          {loading ? <p className="text-sm text-zinc-500">{t("recentSalesLoading")}</p> : null}

          {!loading && !errorKey && sales.length === 0 ? (
            <p className="text-sm text-zinc-500">{t("recentSalesEmpty")}</p>
          ) : null}

          {sales.length > 0 ? (
            <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
              {sales.map((sale) => {
                const totalText =
                  formatMinorForDisplay(sale.totalMinor, sale.currency) ??
                  `${sale.totalMinor} ${sale.currency}`;
                const dateText = formatReceiptDate(sale.soldAt) ?? "";
                const busy = receiptLoadingId !== null;
                return (
                  <li
                    key={sale.id}
                    className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-medium text-zinc-900">{sale.receiptNumber}</p>
                      {dateText ? <p className="text-xs text-zinc-500">{dateText}</p> : null}
                      <p className="text-sm text-zinc-900">{totalText}</p>
                      {sale.status !== "completed" ? (
                        <p className="text-xs text-amber-700">{t("receiptNotCompleted")}</p>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-12 sm:shrink-0"
                      onClick={() => void openReceipt(sale.id)}
                      disabled={busy}
                    >
                      {receiptLoadingId === sale.id ? t("recentSalesLoading") : t("receiptButton")}
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : null}

          {receiptView ? (
            <PosReceiptPanel
              view={receiptView}
              printLabel={t("receiptPrint")}
              closeLabel={t("receiptClose")}
              onClose={() => setReceiptView(null)}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}
