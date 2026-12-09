"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PosReceiptDialog } from "@/components/pos/PosReceiptDialog";
import type { ClosedShiftDetail } from "@/lib/actions/pos-shift-reports";

type Props = {
  businessId: string;
  detail: ClosedShiftDetail;
  backHref: string;
};

function hasCash(shift: ClosedShiftDetail["shift"]): shift is ClosedShiftDetail["shift"] & { expected: string | null; counted: string | null; difference: string | null; reason: string | null; openingFloat: string } {
  return Object.hasOwn(shift, "expected");
}

export function PosClosedShiftDetail({ businessId, detail, backHref }: Props) {
  const t = useTranslations("Pos");
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const shift = detail.shift;
  const cash = hasCash(shift);
  const diffText = cash ? shift.difference : null;
  const isNegative = typeof diffText === "string" && diffText.startsWith("-");

  return (
    <div className="space-y-6">
      <div>
        <Link href={backHref} className="text-sm text-zinc-600 hover:text-zinc-900">
          {t("shiftsBackToList")}
        </Link>
        <h1 className="mt-2 text-xl font-black">{t("shiftsDetailTitle")}</h1>
        <p className="mt-1 text-sm text-zinc-600">{shift.registerName} ({shift.registerCode})</p>
      </div>

      <div className="space-y-1 text-sm">
        <p className="text-zinc-600">{t("shiftsCashierLabel")}</p>
        <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsOpenedAt")}:</span> {shift.openedAt}</p>
        <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsClosedAt")}:</span> {shift.closedAt}</p>
        <p className="text-zinc-700">
          <span className="inline-flex items-center rounded-full border border-zinc-200 px-2 py-0.5 text-xs font-medium text-zinc-700">
            {shift.status === "force_closed" ? t("shiftsStatusForceClosed") : t("shiftsStatusClosed")}
          </span>
        </p>
      </div>

      <div className="space-y-1 text-sm">
        <p className="text-zinc-900"><span className="text-zinc-500">{t("shiftsSalesCount")}:</span> {detail.salesCount}</p>
        {detail.grandTotal !== null ? (
          <p className="text-zinc-900"><span className="text-zinc-500">{t("shiftsGrandTotal")}:</span> {detail.grandTotal}</p>
        ) : null}
      </div>

      {detail.partial ? (
        <p className="text-sm text-amber-800" role="status">{t("shiftsPartialNote")}</p>
      ) : null}

      {detail.paymentTotals ? (
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-zinc-900">{t("shiftsTotalsByMethod")}</h2>
          {detail.paymentTotals.byMethod.length === 0 ? (
            <p className="text-sm text-zinc-500">{t("shiftsNoPayments")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 text-left text-zinc-500">
                    <th className="py-2 pr-4 font-medium">{t("shiftsMethod")}</th>
                    <th className="py-2 pr-4 font-medium">{t("shiftsCount")}</th>
                    <th className="py-2 font-medium">{t("shiftsAmount")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {detail.paymentTotals.byMethod.map((m) => (
                    <tr key={m.method}>
                      <td className="py-2 pr-4 text-zinc-900">{m.method}</td>
                      <td className="py-2 pr-4 text-zinc-700">{m.count}</td>
                      <td className="py-2 text-zinc-900">{m.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {cash && detail.cashStatement ? (
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-zinc-900">{t("shiftsCashStatement")}</h2>
          <div className="space-y-1 text-sm">
            <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsCashOpening")}:</span> {detail.cashStatement.openingFloat}</p>
            <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsCashSales")}:</span> {detail.cashStatement.cashSales}</p>
            <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsCashExpected")}:</span> {detail.cashStatement.expectedCash}</p>
            <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsCashCounted")}:</span> {detail.cashStatement.countedCash ?? "-"}</p>
            <p className="text-zinc-900">
              <span className="text-zinc-500">{t("shiftsDifference")}:</span>{" "}
              <span className={isNegative ? "font-semibold" : ""}>
                {shift.difference ?? "-"}{isNegative ? " (-)" : ""}
              </span>
            </p>
            <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsReason")}:</span> {shift.reason ?? t("shiftsNoReason")}</p>
            {!detail.cashStatement.expectedMatchesComputed ? (
              <p className="text-amber-800" role="status">{t("shiftsCashMismatchNote")}</p>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-zinc-900">{t("shiftsSalesListTitle")}</h2>
        {detail.sales.length === 0 ? (
          <p className="text-sm text-zinc-500">{t("shiftsSalesEmpty")}</p>
        ) : (
          <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
            {detail.sales.map((sale) => (
              <li key={sale.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium text-zinc-900">{sale.receiptNumber}</p>
                  <p className="text-xs text-zinc-500">{sale.soldAt}</p>
                  <p className="text-sm text-zinc-900">{sale.total}</p>
                  {sale.status !== "completed" ? (
                    <p className="text-xs text-amber-700">{t("shiftsNotCompleted")}</p>
                  ) : null}
                </div>
                <Button type="button" variant="outline" className="h-10 sm:shrink-0" onClick={() => setSelectedSaleId(sale.id)}>
                  {t("shiftsReceipt")}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {detail.salesTruncated ? <p className="text-xs text-zinc-500">{t("shiftsSalesTruncated")}</p> : null}
      </section>

      {selectedSaleId ? (
        <PosReceiptDialog
          businessId={businessId}
          saleId={selectedSaleId}
          open={true}
          onClose={() => setSelectedSaleId(null)}
        />
      ) : null}
    </div>
  );
}
