"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { voidPosSale } from "@/lib/actions/pos-sales";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { normalizeVoidReason } from "@/lib/pos/void-input";

type Props = {
  businessId: string;
  saleId: string;
  open: boolean;
  onClose: () => void;
  onVoided: () => void;
};

function makeIdempotencyKey(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* ignore */
  }
  return "void-" + String(Date.now());
}

export function PosVoidSaleDialog({ businessId, saleId, open, onClose, onVoided }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const fieldId = useId();

  const [reason, setReason] = useState("");
  const [idempotencyKey] = useState(() => makeIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  if (!open) return null;

  const normalized = normalizeVoidReason(reason);
  const reasonTooShort = reason.trim().length > 0 && !normalized;
  const canSubmit = normalized !== null && !submitting;

  async function handleConfirm() {
    const nextReason = normalizeVoidReason(reason);
    if (!nextReason || submitting) return;
    setSubmitting(true);
    setErrorKey(null);
    try {
      const res = await voidPosSale({
        businessId,
        saleId,
        reason: nextReason,
        idempotencyKey,
      });
      if (!res.success) {
        setErrorKey(toPosErrorMessageKey(res.messageKey));
        return;
      }
      onVoided();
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
      <div className="w-full max-w-lg space-y-4 rounded-xl border border-zinc-200 bg-white p-5">
        <h2 id={fieldId + "-title"} className="text-base font-semibold text-zinc-900">
          {t("voidSale")}
        </h2>

        <div className="space-y-2">
          <label htmlFor={fieldId} className="block text-sm font-medium text-zinc-900">
            {t("voidReasonLabel")}
          </label>
          <Textarea
            id={fieldId}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setErrorKey(null);
            }}
            rows={3}
            maxLength={500}
            disabled={submitting}
            aria-describedby={fieldId + "-help"}
          />
          <div className="flex items-center justify-between gap-3">
            <p id={fieldId + "-help"} className="text-xs text-zinc-500">
              {t("voidReasonHelp")}
            </p>
            <p className="text-xs text-zinc-500">{reason.trim().length}/500</p>
          </div>
        </div>

        {reasonTooShort ? (
          <p className="text-sm text-red-600" role="alert">{t("voidReasonHelp")}</p>
        ) : null}
        {errorKey ? (
          <p className="text-sm text-red-600" role="alert">{te(errorKey as never)}</p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button type="button" className="h-12" onClick={() => void handleConfirm()} disabled={!canSubmit}>
            {submitting ? t("voidProcessing") : t("voidConfirm")}
          </Button>
          <Button type="button" variant="outline" className="h-12" onClick={onClose} disabled={submitting}>
            {t("voidCancel")}
          </Button>
        </div>
      </div>
    </div>
  );
}
