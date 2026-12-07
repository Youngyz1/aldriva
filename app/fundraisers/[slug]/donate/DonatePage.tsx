"use client";

import { loadBachs } from "@bachs/js";
import { useState, useEffect, useRef } from "react";
import { waitForBachsDonationConfirmation } from "@/lib/bachs-donation-status";
import Image from "next/image";
import { generateUUID } from "@/lib/uuid";
import { safeImageSrc } from "@/lib/image-url";
import LocalBrandedPlaceholder from "@/components/ui/LocalBrandedPlaceholder";
import Link from "next/link";
import { IconShieldCheck as ShieldCheck, IconCreditCard as CreditCard, IconCoins as Coins, IconHeart as Heart } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { LuCreditCard, LuLandmark, LuBitcoin, LuLock } from "react-icons/lu";
import { CheckoutShell, formatMoney } from "@/components/payments";
import ProgressBar from "@/components/ui/ProgressBar";
import { calculateFundraisingPercentage } from "@/lib/fundraising-progress";

// ─── Constants ────────────────────────────────────────────────────────────────

// Tip is now a continuous slider (0–30%) instead of fixed chips, mirroring
// GoFundMe's checkout. Keep a couple of anchor points for the tick labels.
const TIP_MIN = 0;
const TIP_MAX = 30;

// The Bachs/Crypto picker is hidden while Bachs is the fixed default method.
// Crypto stays fully wired; flip this constant to restore the picker.
const SHOW_PAYMENT_METHOD_PICKER = false;

// ─── Types ────────────────────────────────────────────────────────────────────

type DonatePageProps = {
  fundraiserTitle: string;
  fundraiserSlug: string;
  organizerName: string;
  banner: string;
  raised: number;
  goal: number;
  /** Server-resolved visitor country (see lib/request-geo.ts) for the Stripe PaymentElement's billing address default. */
  defaultCountry?: string;
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function DonatePage({
  fundraiserTitle,
  fundraiserSlug,
  organizerName,
  banner,
  raised,
  goal,
  defaultCountry: _defaultCountry,
}: DonatePageProps) {
  const t = useTranslations("Fundraisers.donate");

  // Amount — free-typed by the donor, no preset chips
  const [amount, setAmount] = useState("50");

  // Tip — now driven by a slider (0–30%), with an option to type an exact %.
  const [tipPct, setTipPct] = useState(15);
  const [customTip, setCustomTip] = useState("");
  const [showCustomTip, setShowCustomTip] = useState(false);

  // Give once / Monthly toggle — UI only for now; monthly billing isn't
  // wired up on the backend yet, so the Monthly option is shown but disabled.
  const [showMonthlySoon, setShowMonthlySoon] = useState(false);

  // Donor details
  const [donorName, setDonorName] = useState("");
  const [donorEmail, setDonorEmail] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [message, setMessage] = useState("");

  // Flow state
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  // Bachs and Crypto are the available donor-facing payment methods.
  // Card/Stripe is intentionally hidden for now but preserved in backend code.
  const [paymentMethod, setPaymentMethod] = useState<"bachs" | "crypto">("bachs");
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [bachsNotice, setBachsNotice] = useState<
    "pending" | "cancelled" | "failed" | "timed_out" | null
  >(null);
  const [bachsCheckoutId, setBachsCheckoutId] = useState<string | null>(null);
  const bachsAttemptRef = useRef<{ fingerprint: string; id: string } | null>(null);
  const bachsCheckoutHandleRef = useRef<{ close: () => void } | null>(null);
  const bachsCompletedRef = useRef(false);
  const bachsFailedRef = useRef(false);
  const bachsPollingRef = useRef<{ checkoutId: string; controller: AbortController } | null>(null);
  const [isConfirmingBachs, setIsConfirmingBachs] = useState(false);

  // Receipt state
  const [donationId, setDonationId] = useState<string | null>(null);
  const [confirmedBachsAmount, setConfirmedBachsAmount] = useState<number | null>(null);
  const [isNonprofit, setIsNonprofit] = useState(false);
  const [loadingReceipt, setLoadingReceipt] = useState(false);

  // ─── Stripe redirect-return handler ─────────────────────────────────────────
  // Stripe Link (and other redirect-capable payment methods) redirect the
  // browser to return_url after confirming the payment — even with
  // redirect: "if_required" — when their internal flow requires it.  On
  // reload, React state is fresh (success = false, clientSecret = null) so
  // the Thank You screen would never render without this handler.
  //
  // Stripe appends these query params on a successful redirect:
  //   payment_intent                pi_...
  //   payment_intent_client_secret  pi_..._secret_...
  //   redirect_status               succeeded | processing | failed
  //
  // On succeeded: restore clientSecret so the receipt poll can start, then
  // set success=true to render the Thank You screen.
  // Strip the params from the URL bar so a hard-refresh doesn't re-trigger.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const piClientSecret = sp.get("payment_intent_client_secret");
    const redirectStatus  = sp.get("redirect_status");
    if (piClientSecret && redirectStatus === "succeeded") {
      // Clean the URL bar before touching state so a subsequent refresh
      // lands on the plain donate page rather than re-triggering the effect.
      const cleanUrl =
        window.location.pathname + window.location.hash;
      window.history.replaceState({}, "", cleanUrl);
      setClientSecret(piClientSecret);
      setSuccess(true);
    }
  }, []); // mount-only: URL params don't change after initial render

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const bachsStatus = params.get("bachs");
    if (bachsStatus !== "pending" && bachsStatus !== "cancelled") return;

    setBachsNotice(bachsStatus);
    params.delete("bachs");
    params.delete("checkout_id");
    const query = params.toString();
    const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
    window.history.replaceState({}, "", cleanUrl);
  }, []);

  useEffect(() => {
    if (success) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [success]);

  useEffect(() => () => bachsPollingRef.current?.controller.abort(), []);

  useEffect(() => {
    if (!success || !clientSecret) return;

    setLoadingReceipt(true);
    const piId = clientSecret.split("_secret_")[0];
    let intervalId: any;
    let attempts = 0;

    async function pollLookup() {
      attempts++;
      try {
        const res = await fetch(`/api/receipts/lookup?payment_intent_id=${piId}`);
        if (res.ok) {
          const data = await res.json();
          setDonationId(data.id);
          setIsNonprofit(data.is_nonprofit);
          setLoadingReceipt(false);
          clearInterval(intervalId);
        } else if (attempts > 15) {
          setLoadingReceipt(false);
          clearInterval(intervalId);
        }
      } catch (err) {
        console.error("Receipt lookup error:", err);
      }
    }

    intervalId = setInterval(pollLookup, 2000);
    pollLookup();

    return () => clearInterval(intervalId);
  }, [success, clientSecret]);

  // ─── Derived amounts ────────────────────────────────────────────────────────

  const donationAmount = (() => {
    const raw = Number(amount);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  })();

  const tipAmount = (() => {
    if (customTip) {
      const raw = Number(customTip);
      return Number.isFinite(raw) && raw >= 0 ? raw : 0;
    }
    if (tipPct > 0 && donationAmount >= 1) {
      return Math.round(donationAmount * (tipPct / 100) * 100) / 100;
    }
    return 0;
  })();

  const total = donationAmount + tipAmount;
  const successAmount = confirmedBachsAmount ?? total;
  const isBachsAwaitingConfirmation =
    Boolean(bachsCheckoutId) &&
    (bachsNotice === "pending" || bachsNotice === "timed_out");
  const pct = calculateFundraisingPercentage(raised, goal);

  function pollBachsDonationConfirmation(checkoutId: string) {
    const active = bachsPollingRef.current;
    if (active?.checkoutId === checkoutId) return;
    if (active && active.checkoutId !== checkoutId) {
      active.controller.abort();
    }

    const controller = new AbortController();
    bachsPollingRef.current = { checkoutId, controller };
    setBachsNotice("pending");
    setIsConfirmingBachs(true);
    setPaymentError(null);

    void waitForBachsDonationConfirmation(checkoutId, { signal: controller.signal })
      .then((result) => {
        if (result.status === "aborted") return;
        setIsConfirmingBachs(false);
        setLoadingReceipt(false);
        if (result.status === "confirmed") {
          setDonationId(result.donationId);
          setConfirmedBachsAmount(result.amount);
          setIsNonprofit(result.isNonprofit);
          setBachsNotice(null);
          setSuccess(true);
          return;
        }
        setBachsNotice("timed_out");
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setIsConfirmingBachs(false);
        setLoadingReceipt(false);
        setBachsNotice("timed_out");
      })
      .finally(() => {
        if (
          bachsPollingRef.current?.controller === controller &&
          bachsPollingRef.current?.checkoutId === checkoutId
        ) {
          bachsPollingRef.current = null;
        }
      });
  }

  // ─── Payment handler ────────────────────────────────────────────────────────

  async function handleProceedToPayment() {
    if (donationAmount < 1) {
      setPaymentError("Please select a donation amount of at least $1.");
      return;
    }
    if (isRedirecting || isConfirmingBachs || isBachsAwaitingConfirmation) {
      return;
    }
    // Defensive guard: only Bachs and Crypto are available. Never fall through to Stripe.
    if (paymentMethod !== "bachs" && paymentMethod !== "crypto") {
      setPaymentError("Only Bachs and crypto checkout are available at the moment.");
      return;
    }
    setPaymentError(null);
    setBachsNotice(null);

    if (paymentMethod === "crypto") {
      setIsRedirecting(true);
      try {
        const res = await fetch("/api/crypto/create-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: total,
            currency: "usd",
            fundraiserSlug,
            donorName: anonymous ? "Anonymous" : donorName,
            donorEmail,
            type: "donation",
            message,
            anonymous,
          }),
        });

        const data = await res.json();
        if (!res.ok || !data.paymentUrl) {
          throw new Error(data.error || "Could not start the crypto payment.");
        }
        window.location.href = data.paymentUrl;
      } catch (err) {
        setPaymentError(
          err instanceof Error ? err.message : "Could not initialise crypto payment."
        );
        setIsRedirecting(false);
      }
      return;
    }

    const attempt = {
      amount: donationAmount,
      tip: tipAmount,
      fundraiserSlug,
      donorName,
      donorEmail,
      message,
      anonymous,
      currency: "USD",
    };
    const fingerprint = JSON.stringify(attempt);
    if (bachsAttemptRef.current?.fingerprint !== fingerprint) {
      bachsAttemptRef.current = { fingerprint, id: generateUUID() };
    }

    setIsRedirecting(true);
    bachsCompletedRef.current = false;
    bachsFailedRef.current = false;
    try {
      const res = await fetch("/api/donate/bachs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...attempt,
          checkoutAttemptId: bachsAttemptRef.current.id,
        }),
      });

      const data = await res.json();
      if (
        !res.ok ||
        typeof data.checkoutUrl !== "string" ||
        typeof data.checkoutId !== "string" ||
        !data.checkoutId
      ) {
        throw new Error(data.error || "Could not start Bachs checkout.");
      }
      setBachsCheckoutId(data.checkoutId);
      const bachsBaseUrl = new URL(data.checkoutUrl).origin;
        if (!["https://checkout.bachs.io", "https://sandbox-checkout.bachs.io"].includes(bachsBaseUrl)) {
          throw new Error("Unexpected Bachs checkout host.");
        }
        const bachs = await loadBachs({ baseUrl: bachsBaseUrl });
      bachs.Initialize({ baseUrl: bachsBaseUrl });

      const handle = await bachs.Checkout.open({
        checkoutUrl: data.checkoutUrl,
        options: {
          autoCloseOnComplete: true,
          showCloseButton: true,
        },
        onEvent: (event) => {
          switch (event.type) {
            case "checkout.completed":
              if (bachsCompletedRef.current) break;
              bachsCompletedRef.current = true;
              setIsRedirecting(false);
              pollBachsDonationConfirmation(data.checkoutId);
              break;

            case "checkout.failed":
            case "checkout.expired":
            case "checkout.error":
              bachsPollingRef.current?.controller.abort();
              setIsConfirmingBachs(false);
              setLoadingReceipt(false);
              bachsFailedRef.current = true;
              bachsAttemptRef.current = null;
              setBachsCheckoutId(null);
              setIsRedirecting(false);
              setBachsNotice("failed");
              setPaymentError(
                "Bachs checkout could not be completed. Please try again."
              );
              break;

            case "checkout.closed":
              if (!bachsCompletedRef.current && !bachsFailedRef.current) {
                bachsPollingRef.current?.controller.abort();
                setIsConfirmingBachs(false);
                setLoadingReceipt(false);
                setBachsNotice("cancelled");
                setBachsCheckoutId(null);
              }
              bachsCheckoutHandleRef.current = null;
              setIsRedirecting(false);
              break;
          }
        },
      });

      bachsCheckoutHandleRef.current = handle;
      // Keep the button disabled while the checkout overlay is open; events reset it.
    } catch (err) {
      setPaymentError(
        err instanceof Error ? err.message : "Could not initialise Bachs checkout."
      );
      setIsRedirecting(false);
    }
  }

  // ─── Success screen ──────────────────────────────────────────────────────────

  if (success) {
    const receiptEmail = donorEmail.trim();

    return (
      <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 py-10">
        <div className="w-full max-w-xl rounded-2xl border border-zinc-200 bg-white px-6 py-12 text-center sm:px-10 sm:py-16">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
            <svg
              className="h-8 w-8 text-green-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M4.5 12.75l6 6 9-13.5"
              />
            </svg>
          </div>
          <h1 className="mt-6 text-3xl font-black tracking-tight text-zinc-950">
            Thank you!
          </h1>

          <div className="mt-6">
            <p className="text-4xl font-black tracking-tight text-green-700">
              {formatMoney(successAmount)}
            </p>
            <p className="mt-2 text-lg font-black text-zinc-900">
              {fundraiserTitle}
            </p>
            <p className="mt-1 text-sm text-zinc-500">
              Your donation has been received.
            </p>
          </div>

          {receiptEmail && (
            <p className="mt-5 text-sm text-zinc-500">
              {t("receiptSentTo", { email: receiptEmail })}
            </p>
          )}

          <div className="mt-8 space-y-3">
            {loadingReceipt ? (
              <div className="flex flex-col items-center justify-center py-4">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-green-700 border-t-transparent" />
                <p className="mt-2 text-xs font-semibold text-zinc-400">Generating receipt…</p>
              </div>
            ) : donationId ? (
              <a
                href={`/api/receipts/${donationId}${bachsCheckoutId ? `?checkout_id=${encodeURIComponent(bachsCheckoutId)}` : ""}`}
                className="inline-flex w-full items-center justify-center rounded-xl bg-green-700 px-6 py-3.5 text-sm font-black text-white transition hover:bg-green-800"
              >
                Download Receipt PDF
              </a>
            ) : (
              <p className="text-xs text-zinc-400">{t("receiptPreparing")}</p>
            )}

            <Link
              href={`/fundraisers/${fundraiserSlug}`}
              className="inline-flex w-full items-center justify-center rounded-xl border border-zinc-200 bg-white px-6 py-3 text-sm font-semibold text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-900"
            >
              Back to fundraiser
            </Link>
          </div>

          {donationId && (
            <p className="mt-6 text-xs leading-5 text-zinc-400">
              {isNonprofit
                ? "Tax-deductible donation. This fundraiser is run by a registered nonprofit, so your contribution may qualify for tax-deductible benefits."
                : "This is a standard donation receipt. Donations to individuals are generally not tax-deductible."}
            </p>
          )}
        </div>
      </main>
    );
  }

  // ─── Left column — amount + donor details + payment ─────────────────────────

  const leftColumn = (
    <>
      {/* Fundraiser banner — open context header, image keeps its rounding. */}
      <div className="flex items-center gap-4 border-b border-zinc-200 pb-4">
        <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-xl bg-zinc-100 sm:w-24">
          {safeImageSrc(banner) ? (
            <Image
              src={safeImageSrc(banner)!}
              alt={fundraiserTitle}
              fill
              sizes="(max-width: 640px) 80px, 96px"
              className="object-cover"
            />
          ) : (
            <LocalBrandedPlaceholder variant="fundraiser" title={fundraiserTitle} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
            You&apos;re supporting
          </p>
          <h2 className="mt-0.5 truncate text-base font-black">
            {fundraiserTitle}
          </h2>
          <p className="mt-0.5 truncate text-sm text-zinc-500">
            Your donation will benefit {organizerName}
          </p>
        </div>
      </div>

      {/* Raised amount — open progress block. */}
      <div className="space-y-2 border-b border-zinc-100 pb-4">
        <div className="flex justify-between text-sm">
          <span className="text-zinc-500">
            ${raised.toLocaleString()} raised
          </span>
          <span className="font-black text-green-700">{pct}%</span>
        </div>
        <ProgressBar percentage={pct} height={8} />
        {goal > 0 && (
          <p className="text-xs text-zinc-400">
            Goal: ${goal.toLocaleString()}
          </p>
        )}
      </div>

      {/* Give once / Monthly toggle — Monthly is disabled until recurring billing is wired up */}
      <div className="relative">
        <div className="inline-flex w-full overflow-hidden rounded-full border border-zinc-200 bg-white p-1 sm:w-auto">
          <span className="flex-1 rounded-full bg-green-700 px-6 py-2.5 text-center text-sm font-black text-white sm:flex-initial">
            Give once
          </span>
          <button
            type="button"
            onClick={() => setShowMonthlySoon((v) => !v)}
            className="flex flex-1 cursor-not-allowed items-center justify-center gap-1.5 rounded-full px-6 py-2.5 text-sm font-bold text-zinc-400 sm:flex-initial"
          >
            Monthly
            <Heart className="h-3.5 w-3.5" />
          </button>
        </div>
        {showMonthlySoon && (
          <div className="absolute left-0 top-full z-10 mt-2 rounded-xl border border-zinc-200 bg-zinc-900 px-3 py-2 text-xs font-semibold text-white shadow-lg">
            Monthly giving is coming soon
          </div>
        )}
      </div>

      {/* Amount picker — the bordered input keeps its own boundary. */}
      <div className="border-b border-zinc-100 pb-6">
        <h3 className="mb-4 text-base font-black">Enter your donation</h3>

        <div className="relative flex items-center rounded-2xl border-2 border-zinc-200 px-5 py-4 transition focus-within:border-green-500">
          <span className="text-3xl font-black text-zinc-300">$</span>
          <input
            type="number"
            min="1"
            step="1"
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setClientSecret(null); // reset intent when amount changes
            }}
            placeholder="0"
            className="w-full border-none bg-transparent pl-2 text-3xl font-black text-zinc-900 outline-none placeholder:text-zinc-300"
          />
          <span className="text-sm font-semibold text-zinc-300">USD</span>
        </div>
      </div>

      {/* Tip selector — slider + input keep their own chrome. */}
      <div className="border-b border-zinc-100 pb-6">
        <h3 className="mb-1 text-base font-black">Add a tip to fundgood</h3>
        <p className="mb-5 text-xs text-zinc-400">
          fundgood has a 0% platform fee for organisers — we rely on the
          generosity of donors like you to operate our service.
        </p>

        {!showCustomTip ? (
          <>
            <div className="text-center">
              <span className="text-2xl font-black text-zinc-900">
                {customTip ? Number(customTip) : tipPct}%
              </span>
            </div>
            <input
              type="range"
              min={TIP_MIN}
              max={TIP_MAX}
              step={0.5}
              value={tipPct}
              onChange={(e) => {
                setTipPct(Number(e.target.value));
                setCustomTip("");
                setClientSecret(null);
              }}
              className="mt-3 w-full accent-green-600"
            />
            <div className="mt-1 flex justify-between text-[10px] text-zinc-400">
              <span>0%</span>
              <span>{TIP_MAX}%</span>
            </div>
            <button
              type="button"
              onClick={() => setShowCustomTip(true)}
              className="mx-auto mt-4 block text-xs font-bold text-zinc-500 underline hover:text-zinc-800"
            >
              Enter custom tip
            </button>
          </>
        ) : (
          <div>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 font-black text-zinc-400">
                %
              </span>
              <input
                type="number"
                min="0"
                step="0.5"
                autoFocus
                value={customTip}
                onChange={(e) => {
                  setCustomTip(e.target.value);
                  setClientSecret(null);
                }}
                placeholder="Custom tip %"
                className="w-full rounded-xl border border-zinc-200 py-3 pl-8 pr-4 text-base font-black outline-none transition focus:border-green-500"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setShowCustomTip(false);
                setCustomTip("");
              }}
              className="mx-auto mt-3 block text-xs font-bold text-zinc-500 underline hover:text-zinc-800"
            >
              Use slider instead
            </button>
          </div>
        )}

        {donationAmount >= 1 && tipAmount > 0 && (
          <p className="mt-3 text-center text-xs text-zinc-400">
            = {formatMoney(tipAmount)} tip on {formatMoney(donationAmount)}{" "}
            donation
          </p>
        )}
      </div>

      {/* Donor details — inputs keep their own boundaries. */}
      <div className="space-y-3 border-b border-zinc-100 pb-6">
        <h3 className="border-b border-zinc-100 pb-2 text-base font-black">Your details</h3>

        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="text"
            placeholder="Your name (optional)"
            value={donorName}
            onChange={(e) => setDonorName(e.target.value)}
            disabled={anonymous}
            className="w-full rounded-xl border border-zinc-200 px-4 py-3 text-base outline-none transition focus:border-green-500 disabled:bg-zinc-50 disabled:text-zinc-400"
          />
          <input
            type="email"
            placeholder="Email (optional)"
            value={donorEmail}
            onChange={(e) => setDonorEmail(e.target.value)}
            className="w-full rounded-xl border border-zinc-200 px-4 py-3 text-base outline-none transition focus:border-green-500"
          />
        </div>

        <textarea
          placeholder="Leave a message (optional)"
          maxLength={1000}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={2}
          className="w-full rounded-xl border border-zinc-200 bg-white px-4 py-3 text-base text-zinc-900 placeholder-zinc-400 outline-none transition focus:border-green-500 resize-none"
        />

        <label className="flex cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={anonymous}
            onChange={(e) => setAnonymous(e.target.checked)}
            className="h-4 w-4 accent-green-600"
          />
          <span className="text-sm text-zinc-600">
            Don&apos;t display my name publicly
          </span>
        </label>
      </div>

      {/* Error */}
      {paymentError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">
          {paymentError}
        </div>
      )}

      {bachsNotice && (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-xl border px-4 py-3 text-sm ${
            bachsNotice === "failed"
              ? "border-red-200 bg-red-50 text-red-800"
              : bachsNotice === "cancelled" || bachsNotice === "timed_out"
                ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-green-200 bg-green-50 text-green-900"
          }`}
        >
          {bachsNotice === "pending" &&
            "Checkout completed. We’re waiting for the server to confirm your recorded donation. Please avoid submitting another donation while it is pending."}
          {bachsNotice === "cancelled" &&
            "Checkout was cancelled. No donation is shown as successful unless the server confirms a recorded payment."}
          {bachsNotice === "failed" &&
            "Bachs could not complete this checkout. No donation is shown as successful."}
          {bachsNotice === "timed_out" && (
            <>
              <span>
                We couldn’t confirm the recorded donation yet. No donation is shown as successful. Please wait before trying again.
              </span>
              {bachsCheckoutId && (
                <button
                  type="button"
                  className="ml-2 font-bold underline"
                  onClick={() => pollBachsDonationConfirmation(bachsCheckoutId)}
                >
                  Check again
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Payment method — the donor-facing picker is hidden while Bachs is the
          fixed default. The crypto branch and handler stay wired; flip
          SHOW_PAYMENT_METHOD_PICKER to restore this section. */}
      {SHOW_PAYMENT_METHOD_PICKER && (
        <div
          role="group"
          aria-labelledby="donate-payment-method-heading"
          className="overflow-hidden rounded-2xl border border-zinc-200 bg-white"
        >
          <h3
            id="donate-payment-method-heading"
            className="px-6 pt-6 pb-3 text-base font-black text-zinc-950"
          >
            Payment method
          </h3>

          <button
            type="button"
            onClick={() => setPaymentMethod("bachs")}
            disabled={isRedirecting || isConfirmingBachs || isBachsAwaitingConfirmation}
            aria-pressed={paymentMethod === "bachs"}
            className="flex w-full items-center gap-4 border-t border-zinc-100 px-6 py-4 text-left transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                paymentMethod === "bachs" ? "border-green-600" : "border-zinc-300"
              }`}
            >
              {paymentMethod === "bachs" && (
                <span className="h-2.5 w-2.5 rounded-full bg-green-600" />
              )}
            </span>
            <CreditCard
              className={`h-5 w-5 shrink-0 ${
                paymentMethod === "bachs" ? "text-green-600" : "text-zinc-400"
              }`}
            />
            <span
              className={`text-sm ${
                paymentMethod === "bachs" ? "font-bold text-zinc-900" : "text-zinc-600"
              }`}
            >
              Bachs checkout
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPaymentMethod("crypto")}
            disabled={isRedirecting || isConfirmingBachs || isBachsAwaitingConfirmation}
            aria-pressed={paymentMethod === "crypto"}
            className="flex w-full items-center gap-4 border-t border-zinc-100 px-6 py-4 text-left transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                paymentMethod === "crypto" ? "border-green-600" : "border-zinc-300"
              }`}
            >
              {paymentMethod === "crypto" && (
                <span className="h-2.5 w-2.5 rounded-full bg-green-600" />
              )}
            </span>
            <Coins
              className={`h-5 w-5 shrink-0 ${
                paymentMethod === "crypto" ? "text-green-600" : "text-zinc-400"
              }`}
            />
            <span
              className={`text-sm ${
                paymentMethod === "crypto" ? "font-bold text-zinc-900" : "text-zinc-600"
              }`}
            >
              Crypto
            </span>
          </button>
        </div>
      )}

      {!SHOW_PAYMENT_METHOD_PICKER && (
        <div className="flex flex-col gap-3">
          <p className="text-sm font-semibold text-zinc-800">
            {t("trustPayWith")}
          </p>
          {/* Informational only: no hover, focus or selection affordances. */}
          <ul
            aria-label={t("trustPayWith")}
            className="grid grid-cols-3 gap-3"
          >
            <li className="flex min-w-0 flex-col items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2 py-5">
              <LuCreditCard className="h-8 w-8 text-zinc-800" aria-hidden="true" />
              <span className="min-w-0 break-words text-center text-sm font-semibold text-zinc-800">
                {t("methodCard")}
              </span>
            </li>
            <li className="flex min-w-0 flex-col items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2 py-5">
              <LuLandmark className="h-8 w-8 text-zinc-800" aria-hidden="true" />
              <span className="min-w-0 break-words text-center text-sm font-semibold text-zinc-800">
                {t("methodBank")}
              </span>
            </li>
            <li className="flex min-w-0 flex-col items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2 py-5">
              <LuBitcoin className="h-8 w-8 text-zinc-800" aria-hidden="true" />
              <span className="min-w-0 break-words text-center text-sm font-semibold text-zinc-800">
                {t("methodCrypto")}
              </span>
            </li>
          </ul>
          <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-zinc-600">
            <LuLock className="h-4 w-4" aria-hidden="true" />
            {t("trustSecuredBy")}
          </p>
        </div>
      )}

      {/* Payment section */}
      <button
        onClick={handleProceedToPayment}
        disabled={isRedirecting || isConfirmingBachs || isBachsAwaitingConfirmation || donationAmount < 1}
        className="w-full rounded-2xl bg-green-700 py-4 text-base font-black text-white transition hover:bg-green-800 disabled:cursor-not-allowed disabled:bg-green-300 active:scale-[.99]"
      >
        {isRedirecting ? (
          <span className="flex items-center justify-center gap-2">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            {paymentMethod === "crypto" ? "Redirecting to payment…" : "Opening Bachs checkout…"}
          </span>
        ) : isConfirmingBachs ? (
          <span className="flex items-center justify-center gap-2">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            Confirming your donation…
          </span>
        ) : donationAmount >= 1 ? (
          `${t("cta", { amount: formatMoney(total) })} →`
        ) : (
          t("ctaNow")
        )}
      </button>
    </>
  );

  // ─── Right column — donation protection badge only ───────────────────────────
  // The donation/tip/total breakdown and the raised-amount progress used to
  // live here (inside an OrderSummary card). The total is now only shown on
  // the CTA button, and the raised/progress card moved into the left column,
  // directly under the campaign card, per the latest layout.

  const rightColumn = (
    <div className="flex items-start gap-3 rounded-2xl border border-green-100 bg-green-50 p-4">
      <ShieldCheck className="h-5 w-5 shrink-0 text-green-600 mt-0.5" />
      <p className="text-xs leading-5 text-green-800">
        <span className="font-black">Donation Protection Guarantee — </span>
        We guarantee a full refund if something is not right.
      </p>
    </div>
  );

  // ─── Layout ──────────────────────────────────────────────────────────────────

  return (
    <CheckoutShell
      backHref={`/fundraisers/${fundraiserSlug}`}
      backLabel="Back to fundraiser"
      left={leftColumn}
      right={rightColumn}
      legalText={
        <span className="block text-balance">
          {t.rich("legal", {
            terms: (chunks) => (
              <a href="/terms" className="underline hover:text-zinc-600">
                {chunks}
              </a>
            ),
            privacy: (chunks) => (
              <a href="/privacy" className="underline hover:text-zinc-600">
                {chunks}
              </a>
            ),
          })}
        </span>
      }
    />
  );
}
