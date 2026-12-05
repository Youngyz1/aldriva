"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import type { UserHomepageHeroRequest } from "@/lib/homepage-hero-requests";

const copy = {
  en: {
    title: "Promote your page",
    signedOut: "Sign up or log in to promote your page.",
    signUp: "Sign up",
    logIn: "Log in",
    link: "Page link",
    linkHint: "Use an Aldriva path or a full HTTPS link.",
    submit: "Send request",
    sending: "Sending…",
    payment: "Payment placeholder: payment will be added later. No payment is collected now.",
    success: "Your request was sent.",
    status: "Status",
    statusPending: "Pending",
    statusApproved: "Approved",
    statusDeclined: "Declined",
    noRequests: "Your requests will appear here with their status.",
    requestList: "Your requests",
    adminNote: "Admin response",
    networkError: "Could not send your request. Try again.",
  },
  fr: {
    title: "Faites la promotion de votre page",
    signedOut: "Inscrivez-vous ou connectez-vous pour promouvoir votre page.",
    signUp: "S’inscrire",
    logIn: "Se connecter",
    link: "Lien de la page",
    linkHint: "Utilisez un chemin Aldriva ou un lien HTTPS complet.",
    submit: "Envoyer la demande",
    sending: "Envoi…",
    payment: "Espace réservé au paiement : le paiement sera ajouté plus tard. Aucun paiement n’est collecté actuellement.",
    success: "Votre demande a été envoyée.",
    status: "Statut",
    statusPending: "En attente",
    statusApproved: "Approuvée",
    statusDeclined: "Refusée",
    noRequests: "Vos demandes et leur statut apparaîtront ici.",
    requestList: "Vos demandes",
    adminNote: "Réponse de l’équipe",
    networkError: "Impossible d’envoyer votre demande. Réessayez.",
  },
} as const;

function statusLabel(status: UserHomepageHeroRequest["status"], locale: "en" | "fr") {
  if (status === "approved") return copy[locale].statusApproved;
  if (status === "declined") return copy[locale].statusDeclined;
  return copy[locale].statusPending;
}

export default function PromoteHomepagePageForm({
  locale,
  signedIn,
  initialRequests,
}: {
  locale: "en" | "fr";
  signedIn: boolean;
  initialRequests: UserHomepageHeroRequest[];
}) {
  const t = copy[locale];
  return (
    <section className="border-y border-zinc-200 bg-zinc-50/60">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[0.7fr_1.3fr] lg:gap-16">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t.title}</h2>
          <p className="mt-3 max-w-md text-sm leading-6 text-zinc-600">{t.payment}</p>
        </div>
        <div>
          {signedIn ? <PromoteRequestForm locale={locale} initialRequests={initialRequests} /> : <PromoteHomepageSignIn locale={locale} />}
        </div>
      </div>
    </section>
  );
}

function PromoteRequestForm({ locale, initialRequests }: { locale: "en" | "fr"; initialRequests: UserHomepageHeroRequest[] }) {
  const t = copy[locale];
  const [requests, setRequests] = useState(initialRequests);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [sending, setSending] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSending(true);
    try {
      const response = await fetch("/api/homepage/hero-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link }),
      });
      const result = await response.json();
      if (!response.ok) {
        setSuccess(false);
        setError(typeof result.error === "string" ? result.error : t.networkError);
        requestAnimationFrame(() => errorRef.current?.focus());
        return;
      }
      setRequests((current) => [result.request as UserHomepageHeroRequest, ...current].slice(0, 10));
      setSuccess(true);
      setLink("");
    } catch {
      setError(t.networkError);
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setSending(false);
    }
  }

  return (
    <div>
      <form onSubmit={submit} className="space-y-4">
        {success && (
          <div role="status" className="rounded-xl border border-emerald-200 bg-white px-4 py-3 text-sm font-medium text-emerald-800">
            {t.success} {t.status}: {t.statusPending}.
          </div>
        )}
        {error && (
          <div ref={errorRef} tabIndex={-1} role="alert" className="rounded-xl border border-red-200 bg-white px-4 py-3 text-sm text-red-800 focus:outline-none focus:ring-2 focus:ring-red-700">
            {error}
          </div>
        )}
        <div>
          <label htmlFor="promote-link" className="mb-1.5 block text-sm font-semibold text-zinc-900">{t.link}</label>
          <input
            id="promote-link"
            name="link"
            type="text"
            required
            maxLength={2048}
            autoComplete="url"
            value={link}
            onChange={(event) => setLink(event.target.value)}
            aria-describedby="promote-link-hint"
            className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3.5 text-sm text-zinc-950 outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20"
          />
          <p id="promote-link-hint" className="mt-1.5 text-xs text-zinc-600">{t.linkHint}</p>
        </div>
        <button
          type="submit"
          disabled={sending}
          className="inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--primary)] px-5 text-sm font-semibold text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {sending ? t.sending : t.submit}
        </button>
      </form>

      {requests.length > 0 && (
        <section aria-labelledby="promote-request-history" className="mt-8 border-t border-zinc-200 pt-5">
          <h3 id="promote-request-history" className="text-base font-semibold text-zinc-950">{t.requestList}</h3>
          <ul className="mt-3 divide-y divide-zinc-200">
            {requests.map((request) => (
              <li key={request.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <a href={request.link_url} target="_blank" rel="noopener noreferrer" className="block max-w-full truncate text-sm font-medium text-zinc-800 underline decoration-zinc-300 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]">
                    {request.link_url}
                  </a>
                  <time dateTime={request.created_at} className="mt-1 block text-xs text-zinc-500">
                    {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(request.created_at))}
                  </time>
                  {request.admin_note && <p className="mt-1 text-sm text-zinc-600">{t.adminNote}: {request.admin_note}</p>}
                </div>
                <span className="w-fit shrink-0 rounded-full border border-zinc-300 px-2.5 py-1 text-xs font-semibold text-zinc-700">
                  {t.status}: {statusLabel(request.status, locale)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {requests.length === 0 && <p className="mt-5 text-sm text-zinc-600">{t.noRequests}</p>}
    </div>
  );
}

export function PromoteHomepageSignIn({ locale }: { locale: "en" | "fr" }) {
  const t = copy[locale];
  const redirect = encodeURIComponent(`/${locale}/advertise`);
  return (
    <div>
      <p className="text-base leading-7 text-zinc-700">{t.signedOut}</p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Link href={`/${locale}/signup?redirect=${redirect}`} className="inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--primary)] px-5 text-sm font-semibold text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2">
          {t.signUp}
        </Link>
        <Link href={`/${locale}/login?redirect=${redirect}`} className="inline-flex min-h-11 items-center justify-center rounded-full border border-zinc-300 bg-white px-5 text-sm font-semibold text-zinc-900 transition hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2">
          {t.logIn}
        </Link>
      </div>
    </div>
  );
}
