"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { previewCart, type Cart, type SellSettings } from "@/lib/pos/cart";
import {
  canSubmitPayment,
  exactTenderText,
  previewCashChange,
  type PaymentMethod,
} from "@/lib/pos/payment";
import type { PosStockShortItem } from "@/lib/pos/types";

type ErrorState = {
  messageKey: string | null;
  showUncertain: boolean;
  stockShort: PosStockShortItem[];
  showShiftLink: boolean;
};

type Props = {
  cart: Cart;
  settings: SellSettings;
  paymentMethod: PaymentMethod;
  tenderedText: string;
  submitting: boolean;
  restoredNotice: string | null;
  pendingAttemptNotice: string | null;
  errorState: ErrorState;
  onMethodChange: (method: PaymentMethod) => void;
  onTenderedTextChange: (value: string) => void;
  onPay: () => void;
  backHref?: string;
};

export function PosPaymentPanel({
  cart,
  settings,
  paymentMethod,
  tenderedText,
  submitting,
  restoredNotice,
  pendingAttemptNotice,
  errorState,
  onMethodChange,
  onTenderedTextChange,
  onPay,
  backHref,
}: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");

  const preview = previewCart(cart, settings);
  const totalMinor = preview.totalMinor;
  const totalText = formatMinorForDisplay(totalMinor, settings.currency) ?? `${totalMinor} ${settings.currency}`;

  const cashChange = paymentMethod === "cash"
    ? previewCashChange(totalMinor, tenderedText, settings.currency)
    : null;

  const canSubmit = !submitting && canSubmitPayment({
    previewOk: preview.ok,
    method: paymentMethod,
    tenderedText,
    totalMinor,
    currency: settings.currency,
  });

  const tenderInvalid = paymentMethod === "cash" && tenderedText.trim().length > 0 && cashChange !== null && !cashChange.ok && (cashChange.reason === "invalid" || cashChange.reason === "too_many_decimals" || cashChange.reason === "too_large");
  const tenderShort = paymentMethod === "cash" && cashChange !== null && !cashChange.ok && cashChange.reason === "short";

  function onExact() {
    const exact = exactTenderText(totalMinor, settings.currency);
    if (exact !== null) onTenderedTextChange(exact);
  }

  const showPending = pendingAttemptNotice !== null && cart.lines.length > 0;

  return (
    <section className="space-y-4 border-t border-zinc-200 pt-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-zinc-900">{t("payTitle")}</h2>
        <p className="hidden text-sm text-zinc-600 sm:block">{t("cartTotal")}: <span className="font-medium text-zinc-900">{totalText}</span></p>
      </div>

      {restoredNotice ? <p className="text-sm text-zinc-600">{restoredNotice}</p> : null}
      {showPending ? <p className="text-sm text-amber-700" role="status">{pendingAttemptNotice}</p> : null}

      <div className="space-y-2">
        <p className="text-sm font-medium text-zinc-900">{t("payMethodLabel")}</p>
        <div className="flex gap-2" role="group" aria-label={t("payMethodLabel")}>
          <Button
            type="button"
            variant={paymentMethod === "cash" ? "default" : "outline"}
            className="h-12 flex-1"
            aria-pressed={paymentMethod === "cash"}
            onClick={() => onMethodChange("cash")}
            disabled={submitting}
          >
            {t("payMethodCash")}
          </Button>
          <Button
            type="button"
            variant={paymentMethod === "card_external" ? "default" : "outline"}
            className="h-12 flex-1"
            aria-pressed={paymentMethod === "card_external"}
            onClick={() => onMethodChange("card_external")}
            disabled={submitting}
          >
            {t("payMethodCard")}
          </Button>
        </div>
      </div>

      {paymentMethod === "cash" ? (
        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="pos-tendered">{t("payTenderedLabel")}</Label>
            <div className="flex gap-2">
              <Input
                id="pos-tendered"
                value={tenderedText}
                onChange={(e) => onTenderedTextChange(e.target.value)}
                inputMode="decimal"
                autoComplete="off"
                className="h-12 flex-1"
                disabled={submitting}
              />
              <Button type="button" variant="outline" className="h-12 shrink-0" onClick={onExact} disabled={submitting || !preview.ok}>
                {t("payExactButton")}
              </Button>
            </div>
          </div>

          {cashChange && cashChange.ok ? (
            <p className="text-sm text-zinc-700">
              {t("payChange")}: <span className="font-medium text-zinc-900">{formatMinorForDisplay(cashChange.changeMinor, settings.currency) ?? `${cashChange.changeMinor} ${settings.currency}`}</span>
            </p>
          ) : null}

          {tenderInvalid ? <p className="text-sm text-red-600" role="alert">{t("payTenderInvalid")}</p> : null}
          {tenderShort ? <p className="text-sm text-red-600" role="alert">{t("payTenderShort")}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-zinc-600">{t("payConfirmCard")}</p>
      )}

      {errorState.messageKey ? (
        <p className="text-sm text-red-600" role="alert">{te(errorState.messageKey as never)}</p>
      ) : null}

      {errorState.showUncertain ? (
        <p className="text-sm text-amber-700" role="alert">{t("payUncertain")}</p>
      ) : null}

      {errorState.stockShort.length > 0 ? (
        <div className="space-y-1">
          <p className="text-sm font-medium text-red-600" role="alert">{t("payStockShortTitle")}</p>
          <ul className="space-y-1 text-sm text-red-600">
            {errorState.stockShort.map((item) => (
              <li key={item.itemId}>
                {t("payStockShortLine", { name: item.name, requested: item.requested, available: item.available })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {errorState.showShiftLink && backHref ? (
        <Link href={backHref} className="text-sm font-medium text-zinc-900 underline">
          {t("backToRegisters")}
        </Link>
      ) : null}

      <div className="sticky bottom-0 z-20 -mx-4 border-t border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0 sm:py-0 sm:backdrop-blur-none">
        <div className="mb-2 flex items-center justify-between gap-3 sm:hidden">
          <span className="text-sm font-medium text-zinc-700">{t("cartTotal")}</span>
          <span className="text-base font-semibold text-zinc-900">{totalText}</span>
        </div>
        <Button type="button" className="h-12 min-h-11 w-full" onClick={onPay} disabled={!canSubmit}>
          {submitting ? t("payProcessing") : t("payButton")}
        </Button>
      </div>
    </section>
  );
}
