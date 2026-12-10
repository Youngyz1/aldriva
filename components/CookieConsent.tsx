"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { IconCookie as Cookie } from "@tabler/icons-react";
import { motion, AnimatePresence } from "motion/react";
import { isKitchenPrivatePath } from "@/lib/kitchen/worker-validation";
import { isGuestScannerPath } from "@/components/ChromeGate";

const CONSENT_KEY = "Aldriva-cookie-consent";
export const COOKIE_CONSENT_EVENT = "aldriva-cookie-consent-change";

export default function CookieConsent() {
  const t = useTranslations("Common");
  const pathname = usePathname();
  const isWorkerPath = pathname === null || isKitchenPrivatePath(pathname) || isGuestScannerPath(pathname);
  const [isVisible, setIsVisible] = useState(false);
  const [mounted, setMounted] = useState(false);
  const isInvitation = pathname?.includes("/invitation");
  // Website editor previews render inside a small device iframe — give them
  // the compact corner card, never the full-width bar.
  const isCompactPreview = isInvitation || pathname?.startsWith("/website-preview/");

  useEffect(() => {
    setMounted(true);
    if (isWorkerPath) {
      setIsVisible(false);
      return;
    }

    const consent = window.localStorage.getItem(CONSENT_KEY);
    if (!consent) {
      // Small delay for better transition effect after page load
      const timer = setTimeout(() => setIsVisible(true), 800);
      return () => clearTimeout(timer);
    }
    setIsVisible(false);
  }, [isWorkerPath, pathname]);

  function dismiss(choice: "accepted" | "declined") {
    window.localStorage.setItem(CONSENT_KEY, choice);
    window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_EVENT, { detail: choice }));
    setIsVisible(false);
  }

  if (!mounted || isWorkerPath) return null;

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0, y: 100 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 100 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          className={
            isCompactPreview
              ? "fixed bottom-4 left-4 z-50 max-w-sm rounded-2xl border border-zinc-200 bg-white/95 p-4 shadow-2xl backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/95"
              : "fixed bottom-0 left-0 right-0 z-50 w-full border-t border-zinc-200 bg-white/95 px-6 py-4 shadow-[0_-8px_30px_rgb(0,0,0,0.08)] backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/95"
          }
          role="dialog"
          aria-modal="false"
          aria-label={t("cookieBannerAriaLabel")}
        >
          <div
            className={
              isCompactPreview
                ? "flex flex-col gap-3"
                : "mx-auto flex max-w-7xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
            }
          >
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-[var(--primary)] dark:bg-zinc-800">
                <Cookie className="h-4 w-4" />
              </div>
              <p className="text-sm leading-4 text-zinc-600 dark:text-zinc-400">
                {t("cookieBannerDescription")} {" "}
                <Link
                  href="/cookies"
                  className="font-semibold text-[var(--primary)] underline hover:opacity-80"
                >
                  {t("cookies")}
                </Link>
                .
              </p>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2">
              {/* Decline — ghost / secondary */}
              <button
                id="cookie-decline"
                onClick={() => dismiss("declined")}
                className="rounded-full border border-zinc-300 px-3.5 py-1.5 text-sm font-bold text-zinc-700 transition-all hover:border-zinc-400 hover:bg-zinc-50 active:scale-[0.98] dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                {t("cookieBannerDecline")}
              </button>

              {/* Accept — primary */}
              <button
                id="cookie-accept"
                onClick={() => dismiss("accepted")}
                className="rounded-full bg-[var(--primary)] px-4 py-1.5 text-sm font-black text-white shadow-sm transition-all hover:scale-[1.02] hover:opacity-90 active:scale-[0.98]"
              >
                {t("cookieBannerAccept")}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Helper you can import anywhere to read the current consent decision.
 *
 * Returns:
 *   "accepted"  – visitor accepted all cookies
 *   "declined"  – visitor declined non-essential cookies
 *   null        – no decision recorded yet (banner not yet shown / dismissed)
 *
 * Usage (client components only):
 *   import { getCookieConsent } from "@/components/CookieConsent";
 *   const consent = getCookieConsent();
 *   if (consent === "accepted") { // load analytics ... }
 */
export function getCookieConsent(): "accepted" | "declined" | null {
  if (typeof window === "undefined") return null;
  const value = window.localStorage.getItem(CONSENT_KEY);
  if (value === "accepted" || value === "declined") return value;
  return null;
}
