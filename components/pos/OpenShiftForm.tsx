"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { openPosShift } from "@/lib/actions/pos-shifts";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { parseOpeningFloat } from "@/lib/pos/open-shift-input";

type Props = {
  businessId: string;
  registerId: string;
  currency: string;
  registerHref: string;
};

export function OpenShiftForm({ businessId, registerId, currency, registerHref }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  function onAmountChange(value: string) {
    setAmount(value);
    // A changed amount is a new request; keep key only for retries of the same input.
    idempotencyKeyRef.current = null;
    setError(null);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const parsed = parseOpeningFloat(amount, currency);
    if (!parsed.ok) {
      if (parsed.reason === "empty") setError(t("openingFloatEmpty"));
      else if (parsed.reason === "too_many_decimals") setError(t("openingFloatDecimals"));
      else if (parsed.reason === "too_large") setError(t("openingFloatTooLarge"));
      else setError(t("openingFloatInvalid"));
      return;
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = crypto.randomUUID();
    }
    const idempotencyKey = idempotencyKeyRef.current;

    startTransition(async () => {
      try {
        const result = await openPosShift({
          businessId,
          registerId,
          openingFloatMinor: parsed.minor,
          idempotencyKey,
        });
        if (!result.success) {
          setError(te(toPosErrorMessageKey(result.messageKey) as any));
          return;
        }
        router.push(registerHref);
        router.refresh();
      } catch {
        // Outcome unknown (network/transport failure): keep idempotency key so a retry replays.
        setError(te(toPosErrorMessageKey("generic_error") as any));
        return;
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={`opening-float-${registerId}`}>{t("openingFloatLabel")}</Label>
        <Input
          id={`opening-float-${registerId}`}
          value={amount}
          onChange={(e) => onAmountChange(e.target.value)}
          inputMode="decimal"
          autoComplete="off"
          className="h-12"
          placeholder="0"
        />
        <p className="text-xs text-zinc-500">{t("openingFloatHelp")}</p>
      </div>

      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}

      <Button type="submit" className="h-12 w-full sm:w-auto" disabled={isPending}>
        {isPending ? t("openingShift") : t("openShift")}
      </Button>
    </form>
  );
}
