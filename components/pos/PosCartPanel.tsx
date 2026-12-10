"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { normalizeQuantityInput } from "@/lib/pos/cart-math";
import { isDefaultTaxLabel } from "@/lib/pos/tax-label";
import { exactTenderText } from "@/lib/pos/payment";
import {
  MAX_CART_LINES,
  previewCart,
  type Cart,
  type CartAction,
  type SellSettings,
} from "@/lib/pos/cart";

type Props = {
  cart: Cart;
  settings: SellSettings;
  dispatch: (action: CartAction) => void;
  locked: boolean;
  canDiscount: boolean;
  canPriceOverride: boolean;
  onClear: () => void;
};

export function PosCartPanel({ cart, settings, dispatch, locked, canDiscount, canPriceOverride, onClear }: Props) {
  const t = useTranslations("Pos");
  const locale = useLocale();
  const fr = locale === "fr";
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const preview = previewCart(cart, settings);
  const trimmedTaxLabel = settings.taxLabel?.trim() ?? "";
  const usePlainTaxLabel = isDefaultTaxLabel(settings.taxLabel);
  const taxRowLabel = usePlainTaxLabel
    ? (settings.pricesIncludeTax ? t("cartTaxIncludedPlain") : t("cartTaxPlain"))
    : (settings.pricesIncludeTax
      ? t("cartTaxIncluded", { label: trimmedTaxLabel })
      : t("cartTax", { label: trimmedTaxLabel }));

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-zinc-900">{t("cartTitle")}</h2>
        {cart.lines.length > 0 ? (
          <Button type="button" variant="ghost" className="h-12 px-3" onClick={onClear} disabled={locked}>
            {t("cartClear")}
          </Button>
        ) : null}
      </div>

      {cart.lines.length >= MAX_CART_LINES ? (
        <p className="text-sm text-amber-700" role="status">{t("cartFull")}</p>
      ) : null}

      {cart.lines.length === 0 ? (
        <p className="text-sm text-zinc-500">{t("cartEmpty")}</p>
      ) : (
        <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
          {cart.lines.map((line) => {
            const linePreview = preview.lines.find((l) => l.lineId === line.lineId);
            const qtyOk = normalizeQuantityInput(line.quantity).ok;
            const lineTotalText = linePreview
              ? formatMinorForDisplay(linePreview.totalMinor, settings.currency)
              : null;
            const pricePlaceholder = exactTenderText(line.catalogPriceMinor, settings.currency) ?? line.catalogPriceMinor;
            const isCustom = line.kind === "custom";
            return (
              <li key={line.lineId} className="space-y-3 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-zinc-900">{line.name}</p>
                      {isCustom ? (
                        <span className="inline-flex items-center rounded-full border border-zinc-200 px-2 py-0.5 text-xs text-zinc-600">
                          {t("customBadge")}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-zinc-500">
                      {[line.sku, line.unit].filter(Boolean).join(" · ") || "-"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-12 shrink-0 px-3"
                    onClick={() => dispatch({ type: "REMOVE_LINE", lineId: line.lineId })}
                    disabled={locked}
                  >
                    {t("cartRemoveLine")}
                  </Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                  <div className="space-y-2">
                    <Label htmlFor={`qty-${line.lineId}`}>{t("cartQtyLabel")}</Label>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-12 w-12 shrink-0 px-0"
                        aria-label={t("cartQtyDecrease")}
                        onClick={() => dispatch({ type: "STEP_QTY", lineId: line.lineId, delta: -1 })}
                        disabled={locked}
                      >
                        -
                      </Button>
                      <Input
                        id={`qty-${line.lineId}`}
                        value={line.quantity}
                        onChange={(e) => dispatch({ type: "SET_QTY", lineId: line.lineId, quantity: e.target.value })}
                        inputMode="decimal"
                        autoComplete="off"
                        className="h-12"
                        disabled={locked}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        className="h-12 w-12 shrink-0 px-0"
                        aria-label={t("cartQtyIncrease")}
                        onClick={() => dispatch({ type: "STEP_QTY", lineId: line.lineId, delta: 1 })}
                        disabled={locked}
                      >
                        +
                      </Button>
                    </div>
                  </div>
                  <div className="text-sm text-zinc-900 sm:text-right">
                    <p className="text-xs text-zinc-500">{t("cartLineTotal")}</p>
                    <p className="font-medium">{lineTotalText ?? "—"}</p>
                  </div>
                </div>

                {(() => {
                  const hasAppliedDiscount = !!(line.discountText && line.discountText.trim()) || !!(line.discountMinor && line.discountMinor !== "0");
                  const hasAppliedPrice = !!(line.priceText && line.priceText.trim()) || !!(line.priceOverrideMinor && line.priceOverrideMinor !== "0");
                  const hasAdjustments = canDiscount && !isCustom || canPriceOverride;
                  const showAdj = !!expanded[line.lineId] || hasAppliedDiscount || hasAppliedPrice;
                  if (!hasAdjustments) return null;
                  return (
                    <div className="space-y-2">
                      <button
                        type="button"
                        className="min-h-11 text-sm font-medium text-zinc-700 underline underline-offset-2"
                        onClick={() => setExpanded((prev) => ({ ...prev, [line.lineId]: !showAdj }))}
                        aria-expanded={showAdj}
                        aria-controls={`adj-${line.lineId}`}
                      >
                        {showAdj ? (fr ? "Masquer les ajustements" : "Hide adjustments") : (fr ? "Remise / prix" : "Discount / price")}
                        {(hasAppliedDiscount || hasAppliedPrice) && !showAdj ? (fr ? " (appliqué)" : " (applied)") : ""}
                      </button>
                      {showAdj ? (
                        <div id={`adj-${line.lineId}`} className="space-y-3">
                          {canDiscount && !isCustom ? (
                            <div className="space-y-2">
                              <Label htmlFor={`discount-${line.lineId}`}>{t("adjDiscountLabel")}</Label>
                              <Input
                                id={`discount-${line.lineId}`}
                                value={line.discountText ?? ""}
                                onChange={(e) => dispatch({ type: "SET_DISCOUNT", lineId: line.lineId, text: e.target.value })}
                                inputMode="decimal"
                                autoComplete="off"
                                className="h-12 min-h-11"
                                disabled={locked}
                              />
                            </div>
                          ) : null}
                          {canPriceOverride ? (
                            <div className="space-y-2">
                              <Label htmlFor={`price-${line.lineId}`}>{t("adjPriceLabel")}</Label>
                              <Input
                                id={`price-${line.lineId}`}
                                value={line.priceText ?? ""}
                                onChange={(e) => dispatch({ type: "SET_PRICE", lineId: line.lineId, text: e.target.value })}
                                inputMode="decimal"
                                autoComplete="off"
                                className="h-12 min-h-11"
                                placeholder={pricePlaceholder}
                                disabled={locked}
                              />
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })()}

                {!qtyOk ? <p className="text-sm text-red-600" role="alert">{t("cartQtyInvalid")}</p> : null}
                {linePreview?.adjustmentIssue === "invalid_adjustment" ? (
                  <p className="text-sm text-red-600" role="alert">{t("adjInvalid")}</p>
                ) : null}
                {linePreview?.adjustmentIssue === "discount_too_large" ? (
                  <p className="text-sm text-red-600" role="alert">{t("adjDiscountTooLarge")}</p>
                ) : null}
                {linePreview?.stockWarning ? (
                  <p className="text-sm text-amber-700" role="status">
                    {t("cartStockWarning", {
                      requested: linePreview.stockWarning.requested,
                      available: linePreview.stockWarning.available,
                    })}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <div className="space-y-2 border-t border-zinc-200 pt-4 text-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="text-zinc-600">{t("cartSubtotal")}</span>
          <span className="text-zinc-900">{formatMinorForDisplay(preview.subtotalMinor, settings.currency) ?? "—"}</span>
        </div>
        {preview.discountTotalMinor !== "0" ? (
          <div className="flex items-center justify-between gap-3">
            <span className="text-zinc-600">{t("adjDiscountLabel")}</span>
            <span className="text-zinc-900">{formatMinorForDisplay(preview.discountTotalMinor, settings.currency) ?? "—"}</span>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <span className="text-zinc-600">{taxRowLabel}</span>
          <span className="text-zinc-900">{formatMinorForDisplay(preview.taxTotalMinor, settings.currency) ?? "—"}</span>
        </div>
        <div className="flex items-center justify-between gap-3 font-semibold">
          <span className="text-zinc-900">{t("cartTotal")}</span>
          <span className="text-zinc-900">{formatMinorForDisplay(preview.totalMinor, settings.currency) ?? "—"}</span>
        </div>
        <p className="text-xs text-zinc-500">{t("cartEstimateNote")}</p>
      </div>
    </section>
  );
}
