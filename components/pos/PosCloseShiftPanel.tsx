"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { closePosShift } from "@/lib/actions/pos-shifts";
import { closeFingerprint, normalizeCloseNote, parseCountedCash } from "@/lib/pos/close-shift-input";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { resolveAttemptKey, type SaleAttempt } from "@/lib/pos/sale-attempt";
import type { PosCloseShiftResult } from "@/lib/pos/types";

type Props = {
  businessId: string;
  shiftId: string;
  currency: string;
  canClose: boolean;
  blockedReason: "cart" | "busy" | null;
  onClosed: (result: PosCloseShiftResult, countedMinor: string) => void;
};

function makeAttemptKey(): string | null {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function PosCloseShiftPanel({ businessId, shiftId, currency, canClose, blockedReason, onClosed }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");

  const [open, setOpen] = useState(false);
  const [countedText, setCountedText] = useState("");
  const [noteText, setNoteText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [needNote, setNeedNote] = useState(false);
  const [uncertain, setUncertain] = useState(false);

  const submittingRef = useRef(false);
  const attemptRef = useRef<SaleAttempt | null>(null);

  if (!canClose) return null;

  async function confirmClose() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setErrorKey(null);
    setNeedNote(false);
    setUncertain(false);

    try {
      const counted = parseCountedCash(countedText, currency);
      if (!counted.ok) {
        setErrorKey("closeCountInvalid");
        return;
      }
      const note = normalizeCloseNote(noteText);
      if (!note.ok) {
        setErrorKey("closeNoteInvalid");
        return;
      }

      const fingerprint = closeFingerprint(counted.minor, note.value);
      const attempt = resolveAttemptKey(attemptRef.current, fingerprint, () => {
        const key = makeAttemptKey();
        if (!key) throw new Error("uuid_unavailable");
        return key;
      });
      attemptRef.current = { key: attempt.key, fingerprint: attempt.fingerprint };

      let res;
      try {
        res = await closePosShift({
          businessId,
          shiftId,
          countedCashMinor: counted.minor,
          differenceReason: note.value,
          idempotencyKey: attempt.key,
        });
      } catch {
        setUncertain(true);
        return;
      }

      if (res.success) {
        onClosed(res.data, counted.minor);
        return;
      }

      const key = toPosErrorMessageKey(res.messageKey);
      if (key === "pos_reason_required") {
        setNeedNote(true);
        return;
      }
      if (key === "pos_count_required") {
        setErrorKey("closeCountInvalid");
        return;
      }
      if (key === "generic_error" || key === "pos_unknown") {
        setUncertain(true);
        return;
      }
      setErrorKey(key);
    } catch {
      setErrorKey("generic_error");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section className="space-y-3 border-t border-zinc-200 pt-4">
      <h2 className="text-base font-semibold text-zinc-900">{t("closeTitle")}</h2>

      {blockedReason ? (
        <p className="text-sm text-amber-700" role="status">{t("closeBlockedCart")}</p>
      ) : null}

      {!open ? (
        <Button
          type="button"
          variant="outline"
          className="h-12"
          onClick={() => setOpen(true)}
          disabled={submitting || blockedReason !== null}
        >
          {t("closeButton")}
        </Button>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-zinc-700">{t("closeIntro")}</p>

          <div className="space-y-2">
            <Label htmlFor="pos-close-counted">{t("closeCountedLabel")}</Label>
            <Input
              id="pos-close-counted"
              value={countedText}
              onChange={(e) => {
                setCountedText(e.target.value);
                setErrorKey(null);
                setNeedNote(false);
                setUncertain(false);
              }}
              inputMode="decimal"
              autoComplete="off"
              className="h-12"
              disabled={submitting}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pos-close-note">{t("closeNoteLabel")}</Label>
            <Input
              id="pos-close-note"
              value={noteText}
              onChange={(e) => {
                setNoteText(e.target.value);
                setErrorKey(null);
                setNeedNote(false);
                setUncertain(false);
              }}
              maxLength={500}
              autoComplete="off"
              className="h-12"
              disabled={submitting}
            />
          </div>

          {needNote ? <p className="text-sm text-red-600" role="alert">{t("closeNeedNote")}</p> : null}
          {uncertain ? <p className="text-sm text-amber-700" role="status">{t("closeUncertain")}</p> : null}
          {errorKey === "closeCountInvalid" ? <p className="text-sm text-red-600" role="alert">{t("closeCountInvalid")}</p> : null}
          {errorKey === "closeNoteInvalid" ? <p className="text-sm text-red-600" role="alert">{t("closeNoteInvalid")}</p> : null}
          {errorKey && errorKey !== "closeCountInvalid" && errorKey !== "closeNoteInvalid" ? (
            <p className="text-sm text-red-600" role="alert">{te(errorKey as never)}</p>
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="button" className="h-12" onClick={confirmClose} disabled={submitting || blockedReason !== null}>
              {submitting ? t("closeProcessing") : t("closeConfirmButton")}
            </Button>
            <Button type="button" variant="outline" className="h-12" onClick={() => setOpen(false)} disabled={submitting}>
              {t("closeCancel")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
