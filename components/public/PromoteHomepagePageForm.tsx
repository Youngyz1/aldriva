"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { UserHomepageHeroRequest } from "@/lib/homepage-hero-requests";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const copy = {
  en: {
    title: "Promote your page",
    signedOut: "Sign up or log in to promote your page.",
    signUp: "Sign up",
    logIn: "Log in",
    link: "Page link",
    linkHint: "Use an Aldriva path or a full HTTPS link.",
    checkLink: "Check link",
    checking: "Checking…",
    previewFound: "Link preview",
    fallbackTitle: "Add your own picture and title",
    titleEn: "Title in English",
    titleFr: "Title in French (optional)",
    picture: "Picture",
    pictureHint: "JPEG, PNG, WebP or AVIF. Maximum 10 MB.",
    submit: "Send request",
    sending: "Sending…",
    payment: "Payment placeholder: payment will be added later. No payment is collected now.",
    success: "Your request was sent.",
    status: "Status",
    statusPending: "Pending",
    statusAccepted: "Accepted — awaiting payment",
    statusPublished: "Published",
    statusDeclined: "Declined",
    noRequests: "Your requests will appear here with their status.",
    requestList: "Your requests",
    adminNote: "Admin response",
    networkError: "Could not send your request. Try again.",
    imageRequired: "Choose a supported picture no larger than 10 MB.",
    previewRequired: "Check the link before sending your request.",
  },
  fr: {
    title: "Faites la promotion de votre page",
    signedOut: "Inscrivez-vous ou connectez-vous pour promouvoir votre page.",
    signUp: "S’inscrire",
    logIn: "Se connecter",
    link: "Lien de la page",
    linkHint: "Utilisez un chemin Aldriva ou un lien HTTPS complet.",
    checkLink: "Vérifier le lien",
    checking: "Vérification…",
    previewFound: "Aperçu du lien",
    fallbackTitle: "Ajouter votre propre image et votre titre",
    titleEn: "Titre en anglais",
    titleFr: "Titre en français (facultatif)",
    picture: "Image",
    pictureHint: "JPEG, PNG, WebP ou AVIF. 10 Mo maximum.",
    submit: "Envoyer la demande",
    sending: "Envoi…",
    payment: "Espace réservé au paiement : le paiement sera ajouté plus tard. Aucun paiement n’est collecté actuellement.",
    success: "Votre demande a été envoyée.",
    status: "Statut",
    statusPending: "En attente",
    statusAccepted: "Acceptée — en attente de paiement",
    statusPublished: "Publiée",
    statusDeclined: "Refusée",
    noRequests: "Vos demandes et leur statut apparaîtront ici.",
    requestList: "Vos demandes",
    adminNote: "Réponse de l’équipe",
    networkError: "Impossible d’envoyer votre demande. Réessayez.",
    imageRequired: "Choisissez une image prise en charge de 10 Mo maximum.",
    previewRequired: "Vérifiez le lien avant d’envoyer votre demande.",
  },
} as const;

function statusLabel(status: UserHomepageHeroRequest["status"], locale: "en" | "fr") {
  if (status === "accepted") return copy[locale].statusAccepted;
  if (status === "published") return copy[locale].statusPublished;
  if (status === "declined") return copy[locale].statusDeclined;
  return copy[locale].statusPending;
}

function fileToBase64(file: File) {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  });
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
  const [preview, setPreview] = useState<{ titleEn: string; titleFr: string; imageDataUrl: string } | null>(null);
  const [manual, setManual] = useState(false);
  const [titleEn, setTitleEn] = useState("");
  const [titleFr, setTitleFr] = useState("");
  const [picture, setPicture] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  function resetPreview() {
    setPreview(null);
    setManual(false);
    setPicture(null);
    setTitleEn("");
    setTitleFr("");
  }

  async function checkLink() {
    setError("");
    setSuccess(false);
    setChecking(true);
    resetPreview();
    try {
      const response = await fetch("/api/homepage/hero-requests/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link }),
      });
      const result = await response.json();
      if (response.ok && result.preview) {
        setPreview(result.preview);
      } else if (result.fallbackAvailable) {
        setManual(true);
        setError(typeof result.error === "string" ? result.error : t.networkError);
      } else {
        setError(typeof result.error === "string" ? result.error : t.networkError);
        requestAnimationFrame(() => errorRef.current?.focus());
      }
    } catch {
      setError(t.networkError);
    } finally {
      setChecking(false);
    }
  }

  function selectPicture(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      setPicture(null);
      return;
    }
    if (!IMAGE_TYPES.includes(file.type) || file.size < 1 || file.size > MAX_IMAGE_BYTES) {
      setPicture(null);
      setError(t.imageRequired);
      event.target.value = "";
      return;
    }
    setError("");
    setPicture(file);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess(false);
    if (!preview && !manual) {
      setError(t.previewRequired);
      return;
    }
    if (manual && !picture) {
      setError(t.imageRequired);
      return;
    }
    setSending(true);
    try {
      const media = manual && picture ? {
        titleEn,
        titleFr,
        imageType: picture.type,
        imageSize: picture.size,
        imageBase64: await fileToBase64(picture),
      } : {};
      const response = await fetch("/api/homepage/hero-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link, ...media }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(typeof result.error === "string" ? result.error : t.networkError);
        requestAnimationFrame(() => errorRef.current?.focus());
        return;
      }
      setRequests((current) => [result.request as UserHomepageHeroRequest, ...current].slice(0, 10));
      setSuccess(true);
      setLink("");
      resetPreview();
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
            onChange={(event) => { setLink(event.target.value); resetPreview(); setError(""); setSuccess(false); }}
            aria-describedby="promote-link-hint"
            className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3.5 text-sm text-zinc-950 outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20"
          />
          <p id="promote-link-hint" className="mt-1.5 text-xs text-zinc-600">{t.linkHint}</p>
        </div>
        <button
          type="button"
          onClick={() => void checkLink()}
          disabled={checking || sending || !link.trim()}
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-zinc-300 bg-white px-5 text-sm font-semibold text-zinc-900 transition hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {checking ? t.checking : t.checkLink}
        </button>

        {preview && (
          <div className="flex max-w-xl items-center gap-4 border-y border-zinc-200 py-4">
            <Image src={preview.imageDataUrl} alt="" width={160} height={100} unoptimized className="h-20 w-32 shrink-0 rounded-lg object-cover" />
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{t.previewFound}</p>
              <p className="mt-1 line-clamp-2 text-sm font-semibold text-zinc-950">{locale === "fr" && preview.titleFr ? preview.titleFr : preview.titleEn}</p>
            </div>
          </div>
        )}

        {manual && (
          <fieldset className="space-y-3 border-l-2 border-[var(--primary)] pl-4">
            <legend className="px-1 text-sm font-semibold text-zinc-950">{t.fallbackTitle}</legend>
            <div>
              <label htmlFor="promote-title-en" className="mb-1.5 block text-sm font-medium text-zinc-800">{t.titleEn}</label>
              <input id="promote-title-en" required maxLength={180} value={titleEn} onChange={(event) => setTitleEn(event.target.value)} className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3.5 text-sm text-zinc-950 outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20" />
            </div>
            <div>
              <label htmlFor="promote-title-fr" className="mb-1.5 block text-sm font-medium text-zinc-800">{t.titleFr}</label>
              <input id="promote-title-fr" maxLength={180} value={titleFr} onChange={(event) => setTitleFr(event.target.value)} className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3.5 text-sm text-zinc-950 outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20" />
            </div>
            <div>
              <label htmlFor="promote-picture" className="mb-1.5 block text-sm font-medium text-zinc-800">{t.picture}</label>
              <input id="promote-picture" type="file" required accept="image/jpeg,image/png,image/webp,image/avif" onChange={selectPicture} aria-describedby="promote-picture-hint" className="block min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-800 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-100 file:px-3 file:py-1 file:text-sm file:font-semibold" />
              <p id="promote-picture-hint" className="mt-1.5 text-xs text-zinc-600">{t.pictureHint}</p>
            </div>
            {picture && <p className="text-xs text-zinc-600">{picture.name}</p>}
          </fieldset>
        )}

        {(preview || manual) && (
          <button
            type="submit"
            disabled={sending || checking || (manual && !picture)}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--primary)] px-5 text-sm font-semibold text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {sending ? t.sending : t.submit}
          </button>
        )}
      </form>

      {requests.length > 0 && (
        <section aria-labelledby="promote-request-history" className="mt-8 border-t border-zinc-200 pt-5">
          <h3 id="promote-request-history" className="text-base font-semibold text-zinc-950">{t.requestList}</h3>
          <ul className="mt-3 divide-y divide-zinc-200">
            {requests.map((request) => (
              <li key={request.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <a href={request.link_url} target="_blank" rel="noopener noreferrer" className="block max-w-full truncate text-sm font-medium text-zinc-800 underline decoration-zinc-300 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]">
                    {request.request_title_fr && locale === "fr" ? request.request_title_fr : request.request_title_en || request.link_url}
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
