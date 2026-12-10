"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { createPosSale } from "@/lib/actions/pos-sales";
import type { PosCatalog, PosCloseShiftResult, PosSaleResult, PosStockShortItem } from "@/lib/pos/types";
import {
  buildSaleLinesFromCart,
  cartReducer,
  createEmptyCart,
  previewCart,
  type SellSettings,
} from "@/lib/pos/cart";
import { buildPaymentInput, canSubmitPayment, type PaymentMethod } from "@/lib/pos/payment";
import { fingerprintSale, resolveAttemptKey, type SaleAttempt } from "@/lib/pos/sale-attempt";
import {
  cartStorageKey,
  loadCartRecord,
  purgeStaleCartRecords,
  removeCartRecord,
  saveCartRecord,
  type StoredPaymentDraft,
} from "@/lib/pos/cart-storage";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { formatSignedMinor } from "@/lib/pos/close-shift-input";
import { PosCatalogPanel } from "@/components/pos/PosCatalogPanel";
import { PosCartPanel } from "@/components/pos/PosCartPanel";
import { PosPaymentPanel } from "@/components/pos/PosPaymentPanel";
import { PosSaleSuccess } from "@/components/pos/PosSaleSuccess";
import { PosCustomItemForm } from "@/components/pos/PosCustomItemForm";
import { PosRecentSales } from "@/components/pos/PosRecentSales";
import { PosCloseShiftPanel } from "@/components/pos/PosCloseShiftPanel";
import { PosCashMovementsPanel } from "@/components/pos/PosCashMovementsPanel";

type Props = {
  businessId: string;
  registerId: string;
  shiftId: string;
  backHref: string;
  settings: SellSettings;
  initialCatalog: PosCatalog;
  canDiscount: boolean;
  canPriceOverride: boolean;
  canCustom: boolean;
  canClose: boolean;
  canManage: boolean;
  canCashMovement: boolean;
};

type ErrorState = {
  messageKey: string | null;
  showUncertain: boolean;
  stockShort: PosStockShortItem[];
  showShiftLink: boolean;
};

const EMPTY_ERROR: ErrorState = {
  messageKey: null,
  showUncertain: false,
  stockShort: [],
  showShiftLink: false,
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

export function PosSellScreen({ businessId, registerId, shiftId, backHref, settings, initialCatalog, canDiscount, canPriceOverride, canCustom, canClose, canManage, canCashMovement }: Props) {
  const t = useTranslations("Pos");

  const [cart, dispatch] = useReducer(cartReducer, undefined, createEmptyCart);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [tenderedText, setTenderedText] = useState("");
  const [phase, setPhase] = useState<"selling" | "success">("selling");
  const [saleResult, setSaleResult] = useState<PosSaleResult | null>(null);
  const [errorState, setErrorState] = useState<ErrorState>(EMPTY_ERROR);
  const [restoredNotice, setRestoredNotice] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [salesRefresh, setSalesRefresh] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [hasPendingAttempt, setHasPendingAttempt] = useState(false);
  const [closedResult, setClosedResult] = useState<PosCloseShiftResult | null>(null);
  const [closedCountedMinor, setClosedCountedMinor] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const attemptRef = useRef<SaleAttempt | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const storageKey = cartStorageKey(businessId, registerId, shiftId);

  useEffect(() => {
    const nowMs = Date.now();
    try {
      purgeStaleCartRecords("aldriva:pos:cart:v1:", nowMs);
      const stored = loadCartRecord(storageKey, nowMs);
      if (stored) {
        const rawLines = stored.cart.lines;
        let extraDropped = 0;
        const sanitizedLines = rawLines.flatMap((line) => {
          if (!canCustom && line.kind === "custom") {
            extraDropped += 1;
            return [];
          }
          const next = { ...line };
          if (!canDiscount) delete next.discountText;
          if (!canPriceOverride) delete next.priceText;
          return [next];
        });
        const droppedTotal = stored.dropped + extraDropped;
        if (sanitizedLines.length > 0) {
          dispatch({ type: "REPLACE", cart: { lines: sanitizedLines } });
        }
        if (stored.payment) {
          setPaymentMethod(stored.payment.method);
          setTenderedText(stored.payment.tenderedText);
        }
        if (stored.attempt) {
          attemptRef.current = stored.attempt;
          setHasPendingAttempt(true);
        }
        const notes: string[] = [];
        if (sanitizedLines.length > 0 || stored.attempt) {
          notes.push(t("cartRestored"));
        }
        if (droppedTotal > 0) {
          notes.push(t("cartRestoredDropped", { count: droppedTotal }));
        }
        if (notes.length > 0) setRestoredNotice(notes.join(" "));
      }
    } catch {
      // ignore restore errors
    } finally {
      setHydrated(true);
    }
    // mount-only restore
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      const hasCart = cart.lines.length > 0;
      const hasAttempt = attemptRef.current !== null;
      if (!hasCart && !hasAttempt) {
        removeCartRecord(storageKey);
        return;
      }
      const payment: StoredPaymentDraft = { method: paymentMethod, tenderedText };
      saveCartRecord(storageKey, {
        v: 1,
        savedAt: Date.now(),
        lines: cart.lines,
        payment,
        attempt: attemptRef.current,
      });
    } catch {
      // ignore save errors
    }
  }, [cart, paymentMethod, tenderedText, storageKey, hydrated]);

  function resetError() {
    setErrorState(EMPTY_ERROR);
  }

  function onPaymentMethodChange(method: PaymentMethod) {
    setPaymentMethod(method);
    resetError();
  }

  function onTenderedTextChange(value: string) {
    setTenderedText(value);
    resetError();
  }

  function onNewSale() {
    setPhase("selling");
    setSaleResult(null);
    setErrorState(EMPTY_ERROR);
    setTenderedText("");
    setPaymentMethod("cash");
    attemptRef.current = null;
    setHasPendingAttempt(false);
    setRestoredNotice(null);
    try {
      removeCartRecord(storageKey);
    } catch {
      /* ignore */
    }
  }

  async function handlePay() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    resetError();
    setHasPendingAttempt(false);

    try {
      const preview = previewCart(cart, settings);
      const lines = buildSaleLinesFromCart(cart, settings.currency);
      if (lines.length !== cart.lines.length) {
        setErrorState({ messageKey: "invalid_input", showUncertain: false, stockShort: [], showShiftLink: false });
        return;
      }
      const payment = buildPaymentInput(paymentMethod, tenderedText, settings.currency);
      const allowed = canSubmitPayment({
        previewOk: preview.ok,
        method: paymentMethod,
        tenderedText,
        totalMinor: preview.totalMinor,
        currency: settings.currency,
      });
      if (!payment || lines.length === 0 || !allowed) {
        setErrorState({ messageKey: "invalid_input", showUncertain: false, stockShort: [], showShiftLink: false });
        return;
      }

      const fingerprint = fingerprintSale(lines, payment);
      const attempt = resolveAttemptKey(attemptRef.current, fingerprint, () => {
        const key = makeAttemptKey();
        if (!key) throw new Error("uuid_unavailable");
        return key;
      });
      attemptRef.current = { key: attempt.key, fingerprint: attempt.fingerprint };

      try {
        saveCartRecord(storageKey, {
          v: 1,
          savedAt: Date.now(),
          lines: cart.lines,
          payment: { method: paymentMethod, tenderedText },
          attempt: attemptRef.current,
        });
      } catch {
        /* ignore - attempt is still in memory */
      }

      let res;
      try {
        res = await createPosSale({
          businessId,
          shiftId,
          idempotencyKey: attempt.key,
          lines,
          payment,
        });
      } catch {
        setErrorState({ messageKey: null, showUncertain: true, stockShort: [], showShiftLink: false });
        return;
      }

      if (res.success) {
        setSaleResult(res.data);
        setPhase("success");
        dispatch({ type: "CLEAR" });
        attemptRef.current = null;
        setHasPendingAttempt(false);
        try {
          removeCartRecord(storageKey);
        } catch {
          /* ignore */
        }
        setRefreshToken((n) => n + 1);
        setSalesRefresh((n) => n + 1);
        setRestoredNotice(null);
        return;
      }

      const key = toPosErrorMessageKey(res.messageKey);
      if (key === "generic_error" || key === "pos_unknown") {
        setErrorState({ messageKey: null, showUncertain: true, stockShort: [], showShiftLink: false });
        return;
      }

      if (key === "pos_key_conflict") {
        attemptRef.current = null;
        setHasPendingAttempt(false);
        try {
          if (cart.lines.length > 0) {
            saveCartRecord(storageKey, {
              v: 1,
              savedAt: Date.now(),
              lines: cart.lines,
              payment: { method: paymentMethod, tenderedText },
              attempt: null,
            });
          } else {
            removeCartRecord(storageKey);
          }
        } catch {
          /* ignore */
        }
      }

      const stockShort = Array.isArray(res.stockShort) ? res.stockShort : [];
      if (key === "pos_stock_short" && stockShort.length > 0) {
        setRefreshToken((n) => n + 1);
      }

      setErrorState({
        messageKey: key,
        showUncertain: false,
        stockShort: key === "pos_stock_short" ? stockShort : [],
        showShiftLink: key === "pos_shift_not_open",
      });
    } catch {
      // Covers crypto.randomUUID unavailable and other unexpected issues.
      setErrorState({ messageKey: "generic_error", showUncertain: false, stockShort: [], showShiftLink: false });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const cartLocked = submitting || phase === "success";
  const pendingAttemptNotice = hasPendingAttempt ? t("payPendingNotice") : null;
  const showRestoredNotice = restoredNotice;
  const closeBlockedReason = cart.lines.length > 0 ? "cart" : (submitting || hasPendingAttempt ? "busy" : null);

  if (closedResult) {
    return (
      <div className="space-y-4">
        <div className="space-y-2">
          <h2 className="text-base font-semibold text-zinc-900">{t("closedTitle")}</h2>
          <p className="text-sm text-zinc-700">{t("closedBody")}</p>
          {closedResult.replayed ? (
            <p className="text-sm text-amber-700" role="status">{t("closedReplayed")}</p>
          ) : null}
        </div>

        <div className="space-y-2 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-zinc-600">{t("closedCounted")}</span>
            <span className="text-zinc-900">{formatMinorForDisplay(closedCountedMinor ?? "", settings.currency) ?? closedCountedMinor ?? "—"}</span>
          </div>
          {closedResult.expectedCashMinor !== undefined ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <span className="text-zinc-600">{t("closedExpected")}</span>
                <span className="text-zinc-900">{formatMinorForDisplay(closedResult.expectedCashMinor, settings.currency) ?? closedResult.expectedCashMinor}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-zinc-600">{t("closedDifference")}</span>
                <span className="text-zinc-900">{closedResult.cashDifferenceMinor ? (formatSignedMinor(closedResult.cashDifferenceMinor, settings.currency) ?? closedResult.cashDifferenceMinor) : "—"}</span>
              </div>
            </>
          ) : null}
        </div>

        <a href={backHref} className="text-sm font-medium text-zinc-900 underline">
          {t("backToRegisters")}
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-28 sm:pb-0">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <PosCatalogPanel
            businessId={businessId}
            registerId={registerId}
            currency={settings.currency}
            initialCatalog={initialCatalog}
            cartLineCount={cart.lines.length}
            onAddItem={(item) => {
              if (cartLocked) return;
              dispatch({ type: "ADD_ITEM", item });
              resetError();
            }}
            refreshToken={refreshToken}
            locked={cartLocked}
          />
        </div>

        <div className="space-y-6">
          {phase === "success" && saleResult ? (
            <PosSaleSuccess result={saleResult} businessId={businessId} onNewSale={onNewSale} />
          ) : (
            <>
              <PosCartPanel
                cart={cart}
                settings={settings}
                dispatch={(action) => {
                  if (cartLocked) return;
                  dispatch(action);
                  resetError();
                }}
                locked={cartLocked}
                canDiscount={canDiscount}
                canPriceOverride={canPriceOverride}
                onClear={() => {
                  if (cartLocked) return;
                  dispatch({ type: "CLEAR" });
                  attemptRef.current = null;
                  setHasPendingAttempt(false);
                  setRestoredNotice(null);
                  setTenderedText("");
                  try {
                    removeCartRecord(storageKey);
                  } catch {
                    /* ignore */
                  }
                  resetError();
                }}
              />

              {canCustom && !cartLocked ? (
                <PosCustomItemForm
                  currency={settings.currency}
                  disabled={cartLocked}
                  onAdd={(name, priceMinor) => {
                    if (cartLocked) return;
                    const id = makeAttemptKey();
                    if (!id) {
                      setErrorState({ messageKey: "generic_error", showUncertain: false, stockShort: [], showShiftLink: false });
                      return;
                    }
                    dispatch({ type: "ADD_CUSTOM", lineId: id, name, priceMinor });
                    resetError();
                  }}
                />
              ) : null}

              <PosPaymentPanel
                cart={cart}
                settings={settings}
                paymentMethod={paymentMethod}
                tenderedText={tenderedText}
                submitting={submitting}
                restoredNotice={showRestoredNotice}
                pendingAttemptNotice={pendingAttemptNotice}
                errorState={errorState}
                onMethodChange={onPaymentMethodChange}
                onTenderedTextChange={onTenderedTextChange}
                onPay={handlePay}
                backHref={backHref}
              />
            </>
          )}
        </div>
      </div>

      {closedResult === null ? (
        <PosRecentSales
          businessId={businessId}
          shiftId={shiftId}
          refreshToken={salesRefresh}
          canVoid={canManage}
          canRefund={canManage}
        />
      ) : null}

      {closedResult === null ? (
        <PosCashMovementsPanel
          businessId={businessId}
          shiftId={shiftId}
          currency={settings.currency}
          canRecord={canCashMovement || canManage}
        />
      ) : null}

      <PosCloseShiftPanel
        businessId={businessId}
        shiftId={shiftId}
        currency={settings.currency}
        canClose={canClose}
        blockedReason={closeBlockedReason}
        onClosed={(result, countedMinor) => {
          setClosedResult(result);
          setClosedCountedMinor(countedMinor);
          try {
            removeCartRecord(storageKey);
          } catch {
            /* ignore */
          }
          attemptRef.current = null;
        }}
      />
    </div>
  );
}
