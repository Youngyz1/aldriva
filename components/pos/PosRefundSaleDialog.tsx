"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getPosSaleForRefund, refundPosSale } from "@/lib/actions/pos-sales";
import { listOpenPosShiftsForRefund, type OpenPosShiftOption } from "@/lib/actions/pos-shifts";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { normalizeVoidReason } from "@/lib/pos/void-input";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import type { PosRefundSaleData } from "@/lib/pos/types";

type Props = {
  businessId: string;
  saleId: string;
  open: boolean;
  onClose: () => void;
  onRefunded: () => void;
};

function makeIdempotencyKey(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* ignore */
  }
  return "refund-" + String(Date.now());
}

function sumMinorStrings(values: string[]): string {
  let total = BigInt(0);
  for (const v of values) {
    if (!/^\d+$/.test(v)) return "0";
    total += BigInt(v);
  }
  return total.toString();
}

export function PosRefundSaleDialog({ businessId, saleId, open, onClose, onRefunded }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const fieldId = useId();

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sale, setSale] = useState<PosRefundSaleData | null>(null);
  const [shifts, setShifts] = useState<OpenPosShiftOption[]>([]);
  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);
  const [method, setMethod] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [reason, setReason] = useState("");
  const [idempotencyKey] = useState(() => makeIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setSale(null);
    setShifts([]);
    setSelectedLineIds([]);
    setMethod("");
    setShiftId("");
    setReason("");
    setErrorKey(null);
    void (async () => {
      const saleRes = await getPosSaleForRefund({ businessId, saleId });
      if (cancelled) return;
      if (!saleRes.success) {
        setLoadError(toPosErrorMessageKey(saleRes.messageKey));
        setLoading(false);
        return;
      }
      const nextSale = saleRes.data;
      setSale(nextSale);
      const refundable = nextSale.lines.filter((l) => !l.refunded).map((l) => l.id);
      setSelectedLineIds(refundable);
      setMethod(nextSale.paymentMethods[0] ?? "");
      const shiftRes = await listOpenPosShiftsForRefund({ businessId, branchId: nextSale.branchId });
      if (cancelled) return;
      if (shiftRes.success) {
        setShifts(shiftRes.data);
        if (shiftRes.data.length === 1) setShiftId(shiftRes.data[0].id);
      } else {
        // no-shift case is handled by empty list; permission errors shown
        if (shiftRes.messageKey === "not_allowed") {
          setLoadError(toPosErrorMessageKey(shiftRes.messageKey));
        }
        setShifts([]);
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [open, businessId, saleId]);

  if (!open) return null;

  const refundableLines = (sale?.lines ?? []).filter((l) => !l.refunded);
  const selectedTotalMinor = sumMinorStrings(
    (sale?.lines ?? []).filter((l) => selectedLineIds.includes(l.id) && !l.refunded).map((l) => l.lineTotalMinor),
  );
  const selectedTotalText = sale
    ? (formatMinorForDisplay(selectedTotalMinor, sale.currency) ?? `${selectedTotalMinor} ${sale.currency}`)
    : null;
  const normalized = normalizeVoidReason(reason);
  const reasonTooShort = reason.trim().length > 0 && !normalized;
  const hasShift = shiftId.length > 0;
  const hasLines = selectedLineIds.length > 0;
  const hasMethod = method.length > 0;
  const canSubmit = !!sale && !!normalized && hasShift && hasLines && hasMethod && !submitting && !loading && !loadError;

  function toggleLine(lineId: string, disabled: boolean) {
    if (disabled || submitting) return;
    setSelectedLineIds((prev) => prev.includes(lineId) ? prev.filter((id) => id !== lineId) : [...prev, lineId]);
    setErrorKey(null);
  }

  async function handleConfirm() {
    const nextReason = normalizeVoidReason(reason);
    if (!sale || !nextReason || !shiftId || selectedLineIds.length === 0 || !method || submitting) return;
    setSubmitting(true);
    setErrorKey(null);
    try {
      const res = await refundPosSale({
        businessId,
        saleId,
        shiftId,
        lineIds: selectedLineIds,
        method,
        reason: nextReason,
        idempotencyKey,
      });
      if (!res.success) {
        setErrorKey(toPosErrorMessageKey(res.messageKey));
        return;
      }
      onRefunded();
      onClose();
    } catch {
      setErrorKey("generic_error");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={fieldId + "-title"}
    >
      <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto space-y-4 rounded-xl border border-zinc-200 bg-white p-5">
        <h2 id={fieldId + "-title"} className="text-base font-semibold text-zinc-900">
          {t("refundDialogTitle")}
        </h2>

        {loading ? <p className="text-sm text-zinc-500">{t("saleReceiptLoading")}</p> : null}
        {loadError ? <p className="text-sm text-red-600" role="alert">{te(loadError as never)}</p> : null}

        {sale ? (
          <>
            <div className="space-y-2">
              <p className="text-sm font-medium text-zinc-900">{t("refundSelectLines")}</p>
              <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
                {sale.lines.map((line) => {
                  const checked = selectedLineIds.includes(line.id);
                  const disabled = line.refunded || submitting;
                  const amount = formatMinorForDisplay(line.lineTotalMinor, sale.currency) ?? `${line.lineTotalMinor} ${sale.currency}`;
                  return (
                    <li key={line.id} className="flex items-start gap-3 py-3">
                      <input
                        id={`${fieldId}-line-${line.id}`}
                        type="checkbox"
                        className="mt-1 h-4 w-4"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => toggleLine(line.id, disabled)}
                      />
                      <label htmlFor={`${fieldId}-line-${line.id}`} className="min-w-0 flex-1 text-sm">
                        <span className="block text-zinc-900">{line.name}</span>
                        <span className="block text-zinc-500">{amount}</span>
                        {line.refunded ? <span className="block text-xs text-amber-700">{t("refundLineAlreadyRefunded")}</span> : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
              {refundableLines.length === 0 ? (
                <p className="text-sm text-zinc-500">{t("refundLineAlreadyRefunded")}</p>
              ) : null}
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-zinc-900">{t("refundTotalLabel")}</p>
              <p className="text-sm text-zinc-900">{selectedTotalText}</p>
              {!hasLines ? <p className="text-xs text-red-600">{t("refundNoLinesSelected")}</p> : null}
            </div>

            <div className="space-y-2">
              <label htmlFor={`${fieldId}-method`} className="block text-sm font-medium text-zinc-900">{t("refundMethodLabel")}</label>
              <select
                id={`${fieldId}-method`}
                className="h-12 w-full rounded-xl border border-zinc-300 bg-white px-3 text-sm"
                value={method}
                disabled={submitting || sale.paymentMethods.length === 0}
                onChange={(e) => { setMethod(e.target.value); setErrorKey(null); }}
              >
                {sale.paymentMethods.length === 0 ? <option value="">{t("refundMethodLabel")}</option> : null}
                {sale.paymentMethods.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label htmlFor={`${fieldId}-shift`} className="block text-sm font-medium text-zinc-900">{t("refundShiftLabel")}</label>
              {shifts.length === 0 ? (
                <p className="text-sm text-amber-800" role="status">{t("refundNoOpenShift")}</p>
              ) : (
                <select
                  id={`${fieldId}-shift`}
                  className="h-12 w-full rounded-xl border border-zinc-300 bg-white px-3 text-sm"
                  value={shiftId}
                  disabled={submitting}
                  onChange={(e) => { setShiftId(e.target.value); setErrorKey(null); }}
                >
                  <option value="">{t("refundShiftLabel")}</option>
                  {shifts.map((s) => (
                    <option key={s.id} value={s.id}>{s.registerName} ({s.registerCode})</option>
                  ))}
                </select>
              )}
              {shifts.length > 1 ? <p className="text-xs text-zinc-500">{t("refundShiftLabel")}</p> : null}
            </div>

            <div className="space-y-2">
              <label htmlFor={`${fieldId}-reason`} className="block text-sm font-medium text-zinc-900">{t("refundReasonLabel")}</label>
              <Textarea
                id={`${fieldId}-reason`}
                value={reason}
                onChange={(e) => { setReason(e.target.value); setErrorKey(null); }}
                rows={3}
                maxLength={500}
                disabled={submitting}
                aria-describedby={`${fieldId}-reason-help`}
              />
              <div className="flex items-center justify-between gap-3">
                <p id={`${fieldId}-reason-help`} className="text-xs text-zinc-500">{t("refundReasonHelp")}</p>
                <p className="text-xs text-zinc-500">{reason.trim().length}/500</p>
              </div>
            </div>

            {reasonTooShort ? <p className="text-sm text-red-600" role="alert">{t("refundReasonHelp")}</p> : null}
            {errorKey ? <p className="text-sm text-red-600" role="alert">{te(errorKey as never)}</p> : null}

            <div className="flex flex-wrap gap-2">
              <Button type="button" className="h-12" onClick={() => void handleConfirm()} disabled={!canSubmit}>
                {submitting ? t("refundProcessing") : t("refundConfirm")}
              </Button>
              <Button type="button" variant="outline" className="h-12" onClick={onClose} disabled={submitting}>
                {t("refundCancel")}
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
