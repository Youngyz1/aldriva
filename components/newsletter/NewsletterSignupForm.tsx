"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { IconSend as Send } from "@tabler/icons-react";
import { getNewsletterFormToken, subscribeToNewsletter } from "@/lib/actions/newsletter";
import { cn } from "@/lib/utils";

type Status = "idle" | "sending" | "checkEmail" | "error";

/**
 * Newsletter sign-up shared by the footer and the Articles landing page.
 *
 * Double opt-in: a successful submit only requests a confirmation email and
 * always shows the same "check your inbox" message, whether or not the address
 * was already registered. It never claims the person is subscribed.
 */
export function NewsletterSignupForm({
  source,
  variant = "compact",
}: {
  source: "footer" | "articles";
  variant?: "compact" | "feature";
}) {
  const t = useTranslations("Newsletter");
  const locale = useLocale();
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [validation, setValidation] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [isPending, startTransition] = useTransition();
  const honeypotRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    getNewsletterFormToken()
      .then((result) => {
        if (!cancelled) setToken(result.token);
      })
      .catch(() => {
        // The server rejects an empty token; the submit path still degrades safely.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidation(null);

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setValidation(t("invalidEmail"));
      return;
    }
    if (!consent) {
      setValidation(t("consentRequired"));
      return;
    }
    if (!token) {
      setStatus("error");
      return;
    }

    setStatus("sending");
    startTransition(async () => {
      try {
        const result = await subscribeToNewsletter({
          email,
          language: locale === "fr" ? "fr" : "en",
          source,
          token,
          consent,
          company: honeypotRef.current?.value ?? "",
        });
        // The action deliberately returns ok for every path so list membership
        // is never disclosed. A missing token or rejected submission just
        // sends nothing while showing the same message.
        if (result.ok) {
          setStatus("checkEmail");
          setEmail("");
          setConsent(false);
        } else {
          setStatus("error");
        }
      } catch {
        setStatus("error");
      }
    });
  }

  const busy = isPending || status === "sending";
  const isFeature = variant === "feature";

  return (
    <div className={cn("w-full", isFeature && "mx-auto max-w-xl")}>
      {status === "checkEmail" ? (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold leading-6 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          {t("checkEmail")}
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="w-full">
          {/* Honeypot: hidden from people, irresistible to naive bots. */}
          <input
            ref={honeypotRef}
            type="text"
            name="company"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="absolute left-[-9999px] h-0 w-0 opacity-0"
          />

          <div className={cn("flex w-full flex-col gap-2 sm:flex-row")}>
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              inputMode="email"
              maxLength={320}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (validation) setValidation(null);
                if (status === "error") setStatus("idle");
              }}
              placeholder={t("emailPlaceholder")}
              aria-label={t("emailPlaceholder")}
              className={cn(
                "h-11 w-full min-w-0 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-950 outline-none transition placeholder:text-zinc-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-white",
                isFeature && "h-12"
              )}
            />
            <button
              type="submit"
              disabled={busy}
              className={cn(
                "inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-5 text-sm font-bold text-white transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-60",
                isFeature && "h-12 px-7"
              )}
            >
              {busy ? t("sending") : t("subscribe")}
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <label className="mt-2.5 flex items-start gap-2 text-xs leading-5 text-zinc-600 dark:text-zinc-400">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => {
                setConsent(event.target.checked);
                if (validation) setValidation(null);
              }}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-zinc-300 accent-orange-600"
            />
            <span>
              {t("consent")}{" "}
              <Link
                href="/privacy#newsletter-and-email-updates"
                className="font-semibold text-orange-700 underline underline-offset-2 hover:text-orange-800 dark:text-orange-400"
              >
                {t("privacyLink")}
              </Link>
            </span>
          </label>

          {validation && (
            <p role="alert" className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">
              {validation}
            </p>
          )}
          {status === "error" && (
            <p role="alert" className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">
              {t("error")}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
