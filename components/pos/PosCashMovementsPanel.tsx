"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { listPosCashMovementsForShift, type PosCashMovement } from "@/lib/actions/pos-cash-movements";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { PosCashMovementDialog } from "@/components/pos/PosCashMovementDialog";

type Props = {
  businessId: string;
  shiftId: string;
  currency: string;
  canRecord: boolean;
  refreshToken?: number;
};

export function PosCashMovementsPanel({ businessId, shiftId, currency, canRecord, refreshToken = 0 }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const [rows, setRows] = useState<PosCashMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [dialogType, setDialogType] = useState<"pay_in" | "pay_out" | null>(null);
  const [localRefresh, setLocalRefresh] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorKey(null);
    void (async () => {
      const res = await listPosCashMovementsForShift({ businessId, shiftId, currency });
      if (cancelled) return;
      if (!res.success) {
        setErrorKey(toPosErrorMessageKey(res.messageKey));
        setRows([]);
      } else {
        setRows(res.data);
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [businessId, shiftId, currency, refreshToken, localRefresh]);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-zinc-900">{t("cashMovementListTitle")}</h2>
        {canRecord ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-11 min-h-11" onClick={() => setDialogType("pay_in")}>
              {t("cashMovementPayIn")}
            </Button>
            <Button type="button" variant="outline" className="h-11 min-h-11" onClick={() => setDialogType("pay_out")}>
              {t("cashMovementPayOut")}
            </Button>
          </div>
        ) : null}
      </div>

      {loading ? <p className="text-sm text-zinc-500">{t("loading")}</p> : null}
      {errorKey ? <p className="text-sm text-red-600" role="alert">{te(errorKey as never)}</p> : null}
      {!loading && !errorKey && rows.length === 0 ? (
        <p className="text-sm text-zinc-500">{t("cashMovementEmpty")}</p>
      ) : null}
      {!loading && rows.length > 0 ? (
        <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
          {rows.map((m) => (
            <li key={m.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-zinc-900">
                  {m.type === "pay_in" ? t("cashMovementPayIn") : t("cashMovementPayOut")}
                </p>
                <p className="text-xs text-zinc-500">{m.createdAt}</p>
                <p className="text-sm text-zinc-700 break-words">{m.reason}</p>
              </div>
              <p className="text-sm font-medium text-zinc-900 sm:shrink-0">{m.amount}</p>
            </li>
          ))}
        </ul>
      ) : null}

      {dialogType ? (
        <PosCashMovementDialog
          businessId={businessId}
          shiftId={shiftId}
          currency={currency}
          type={dialogType}
          open={true}
          onClose={() => setDialogType(null)}
          onRecorded={() => { setLocalRefresh((n) => n + 1); }}
        />
      ) : null}
    </section>
  );
}
