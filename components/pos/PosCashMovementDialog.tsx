"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { recordPosCashMovement } from "@/lib/actions/pos-cash-movements";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { parseOpeningFloat } from "@/lib/pos/open-shift-input";
import { normalizeVoidReason } from "@/lib/pos/void-input";

type Props = {
  businessId: string;
  shiftId: string;
  currency: string;
  type: "pay_in" | "pay_out";
  open: boolean;
  onClose: () => void;
  onRecorded: () => void;
};

function makeIdempotencyKey(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* ignore */
  }
  return "cash-move-" + String(Date.now());
}

export function PosCashMovementDialog({ businessId, shiftId, currency, type, open, onClose, onRecorded }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const fieldId = useId();

  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [idempotencyKey] = useState(() => makeIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  if (!open) return null;

  const parsedAmount = parseOpeningFloat(amount, currency);
  const amountOk = parsedAmount.ok && BigInt(parsedAmount.minor) > BigInt(0);
  const normalizedReason = normalizeVoidReason(reason);
  const reasonTooShort = reason.trim().length > 0 && !normalizedReason;
  const canSubmit = amountOk && !!normalizedReason && !submitting && !success;

  async function handleConfirm() {
    const nextReason = normalizeVoidReason(reason);
    const amt = parseOpeningFloat(amount, currency);
    if (!nextReason || !amt.ok || BigInt(amt.minor) <= BigInt(0) || submitting) return;
    setSubmitting(true);
    setErrorKey(null);
    try {
      const res = await recordPosCashMovement({
        businessId,
        shiftId,
        type,
        amount,
        currency,
        reason: nextReason,
        idempotencyKey,
      });
      if (!res.success) {
        setErrorKey(toPosErrorMessageKey(res.messageKey));
        return;
      }
      setSuccess(true);
      onRecorded();
    } catch {
      setErrorKey("generic_error");
    } finally {
      setSubmitting(false);
    }
  }

  const title = type === "pay_in" ? t("cashMovementPayInTitle") : t("cashMovementPayOutTitle");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={fieldId + "-title"}
    >
      <div className="w-full max-w-lg space-y-4 rounded-xl border border-zinc-200 bg-white p-5">
        <h2 id={fieldId + "-title"} className="text-base font-semibold text-zinc-900">{title}</h2>

        <div className="space-y-1">
          <label htmlFor={fieldId + "-amount"} className="block text-sm font-medium text-zinc-900">
            {t("cashMovementAmountLabel")}
          </label>
          <Input
            id={fieldId + "-amount"}
            inputMode="decimal"
            value={amount}
            disabled={submitting || success}
            onChange={(e) => { setAmount(e.target.value); setErrorKey(null); }}
            placeholder={currency}
          />
          {!amountOk && amount.trim().length > 0 ? (
            <p className="text-xs text-red-600">{te("invalid_input")}</p>
          ) : null}
        </div>

        <div className="space-y-1">
          <label htmlFor={fieldId + "-reason"} className="block text-sm font-medium text-zinc-900">
            {t("cashMovementReasonLabel")}
          </label>
          <Textarea
            id={fieldId + "-reason"}
            value={reason}
            disabled={submitting || success}
            onChange={(e) => { setReason(e.target.value); setErrorKey(null); }}
            rows={3}
          />
          <p className="text-xs text-zinc-500">{t("cashMovementReasonHelp")}</p>
          {reasonTooShort ? <p className="text-xs text-red-600">{t("cashMovementReasonHelp")}</p> : null}
        </div>

        {errorKey ? <p className="text-sm text-red-600" role="alert">{te(errorKey as never)}</p> : null}
        {success ? (
          <p className="text-sm text-green-700" role="status">
            {type === "pay_in" ? t("cashMovementSuccessPayIn") : t("cashMovementSuccessPayOut")}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2 justify-end">
          <Button type="button" variant="outline" className="h-11 min-h-11" onClick={onClose} disabled={submitting}>
            {success ? t("close") : t("cashMovementCancel")}
          </Button>
          {!success ? (
            <Button type="button" className="h-11 min-h-11" onClick={() => void handleConfirm()} disabled={!canSubmit}>
              {submitting ? t("cashMovementProcessing") : t("cashMovementConfirm")}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
