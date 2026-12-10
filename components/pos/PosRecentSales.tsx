"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { listPosSalesForShift } from "@/lib/actions/pos-sales";
import type { PosSaleSummary } from "@/lib/pos/types";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { formatReceiptDate } from "@/lib/pos/receipt-view";
import { PosReceiptDialog } from "@/components/pos/PosReceiptDialog";
import { PosVoidSaleDialog } from "@/components/pos/PosVoidSaleDialog";
import { PosRefundSaleDialog } from "@/components/pos/PosRefundSaleDialog";

type Props = {
  businessId: string;
  shiftId: string;
  refreshToken: number;
  canVoid: boolean;
  canRefund: boolean;
};

/**
 * Collapsed "Recent sales" list for the current shift. Opening it (or a new
 * sale while it is open) reloads the last 20 sales; each row can open the
 * receipt in a dialog.
 */
export function PosRecentSales({ businessId, shiftId, refreshToken, canVoid, canRefund }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [sales, setSales] = useState<PosSaleSummary[]>([]);
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [voidSaleId, setVoidSaleId] = useState<string | null>(null);
  const [refundSaleId, setRefundSaleId] = useState<string | null>(null);

  const requestSeq = useRef(0);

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
            <p className="text-sm text-red-600" role="alert">{te(errorKey as never)}</p>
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
                return (
                  <li
                    key={sale.id}
                    className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-medium text-zinc-900">{sale.receiptNumber}</p>
                      {dateText ? <p className="text-xs text-zinc-500">{dateText}</p> : null}
                      <p className="text-sm text-zinc-900">{totalText}</p>
                      {sale.status === "voided" ? (
                        <p className="text-xs text-amber-700">{t("saleVoidedLabel")}</p>
                      ) : sale.status === "refunded" ? (
                        <p className="text-xs text-amber-700">{t("saleRefundedLabel")}</p>
                      ) : sale.status === "partially_refunded" ? (
                        <p className="text-xs text-amber-700">{t("salePartiallyRefundedLabel")}</p>
                      ) : sale.status !== "completed" ? (
                        <p className="text-xs text-amber-700">{t("receiptNotCompleted")}</p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-2 sm:shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-12"
                        onClick={() => setSelectedSaleId(sale.id)}
                      >
                        {t("receiptButton")}
                      </Button>
                      {canVoid && sale.status === "completed" ? (
                        <Button
                          type="button"
                          variant="outline"
                          className="h-12"
                          onClick={() => setVoidSaleId(sale.id)}
                        >
                          {t("voidSale")}
                        </Button>
                      ) : null}
                      {canRefund && (sale.status === "completed" || sale.status === "partially_refunded") ? (
                        <Button
                          type="button"
                          variant="outline"
                          className="h-12"
                          onClick={() => setRefundSaleId(sale.id)}
                        >
                          {t("refundSale")}
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}

          {selectedSaleId ? (
            <PosReceiptDialog
              businessId={businessId}
              saleId={selectedSaleId}
              open={true}
              onClose={() => setSelectedSaleId(null)}
            />
          ) : null}

          {voidSaleId ? (
            <PosVoidSaleDialog
              businessId={businessId}
              saleId={voidSaleId}
              open={true}
              onClose={() => setVoidSaleId(null)}
              onVoided={() => {
                setVoidSaleId(null);
                void loadSales();
              }}
            />
          ) : null}

          {refundSaleId ? (
            <PosRefundSaleDialog
              businessId={businessId}
              saleId={refundSaleId}
              open={true}
              onClose={() => setRefundSaleId(null)}
              onRefunded={() => {
                setRefundSaleId(null);
                void loadSales();
              }}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}
