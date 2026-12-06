"use client";

import { useLocale } from "next-intl";
import { useState, type FormEvent } from "react";

const copy = {
  en: {
    heading: "Add a picture manually",
    titleEn: "Title in English",
    titleFr: "Title in French (optional)",
    image: "Picture (JPEG, PNG, WebP or AVIF, up to 10 MB)",
    submit: "Publish with this picture",
    working: "Publishing…",
    cancel: "Cancel",
    error: "The picture could not be saved. The request remains pending.",
  },
  fr: {
    heading: "Ajouter une image manuellement",
    titleEn: "Titre en anglais",
    titleFr: "Titre en français (facultatif)",
    image: "Image (JPEG, PNG, WebP ou AVIF, jusqu’à 10 Mo)",
    submit: "Publier avec cette image",
    working: "Publication…",
    cancel: "Annuler",
    error: "Impossible d’enregistrer l’image. La demande reste en attente.",
  },
} as const;

export default function HomepageHeroManualRequestForm({
  requestId,
  slot,
  onCancel,
  onPublished,
}: {
  requestId: string;
  slot: number;
  onCancel: () => void;
  onPublished: () => Promise<void> | void;
}) {
  const locale = useLocale() === "fr" ? "fr" : "en";
  const t = copy[locale];
  const [titleEn, setTitleEn] = useState("");
  const [titleFr, setTitleFr] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!image) return;
    setWorking(true);
    setError("");
    const body = new FormData();
    body.set("id", requestId);
    body.set("slot", String(slot));
    body.set("titleEn", titleEn);
    body.set("titleFr", titleFr);
    body.set("image", image);
    try {
      const response = await fetch("/api/admin/homepage/requests/manual", { method: "POST", body });
      const data = await response.json();
      if (!response.ok) {
        setError(typeof data.error === "string" ? data.error : t.error);
        return;
      }
      await onPublished();
    } catch {
      setError(t.error);
    } finally {
      setWorking(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-3 border-l-2 border-[var(--primary)] pl-4">
      <h3 className="text-sm font-semibold text-zinc-950">{t.heading}</h3>
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      <div>
        <label htmlFor={`manual-request-title-en-${requestId}`} className="mb-1 block text-sm font-medium text-zinc-800">{t.titleEn}</label>
        <input id={`manual-request-title-en-${requestId}`} required maxLength={180} value={titleEn} onChange={(event) => setTitleEn(event.target.value)} className="min-h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] sm:max-w-md" />
      </div>
      <div>
        <label htmlFor={`manual-request-title-fr-${requestId}`} className="mb-1 block text-sm font-medium text-zinc-800">{t.titleFr}</label>
        <input id={`manual-request-title-fr-${requestId}`} maxLength={180} value={titleFr} onChange={(event) => setTitleFr(event.target.value)} className="min-h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] sm:max-w-md" />
      </div>
      <div>
        <label htmlFor={`manual-request-image-${requestId}`} className="mb-1 block text-sm font-medium text-zinc-800">{t.image}</label>
        <input id={`manual-request-image-${requestId}`} type="file" required accept="image/jpeg,image/png,image/webp,image/avif" onChange={(event) => setImage(event.target.files?.[0] ?? null)} className="block min-h-10 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-800 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-100 file:px-3 file:py-1 file:text-sm file:font-semibold sm:max-w-md" />
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={working || !image} className="min-h-10 rounded-md bg-[var(--primary)] px-4 text-sm font-semibold text-white hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">{working ? t.working : t.submit}</button>
        <button type="button" disabled={working} onClick={onCancel} className="min-h-10 rounded-md border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-50">{t.cancel}</button>
      </div>
    </form>
  );
}
