"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { HomepageHeroCard } from "@/lib/homepage-hero-cards";

export default function HomepageHeroManualForm({
  link,
  slot,
  requestId,
  onCancel,
  onSaved,
}: {
  link: string;
  slot: number;
  requestId?: string;
  onCancel: () => void;
  onSaved: (result: { card?: HomepageHeroCard }) => void;
}) {
  const t = useTranslations("HomepageHeroManual");
  const [titleEn, setTitleEn] = useState("");
  const [titleFr, setTitleFr] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const imageId = `hero-manual-image-${requestId ?? slot}`;
  const englishId = `hero-manual-title-en-${requestId ?? slot}`;
  const frenchId = `hero-manual-title-fr-${requestId ?? slot}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!image) { setError(t("invalidImage")); return; }
    if (!titleEn.trim()) { setError(t("invalidTitle")); return; }
    const form = new FormData();
    form.set("slot", String(slot));
    form.set("link", link);
    form.set("titleEn", titleEn);
    form.set("titleFr", titleFr);
    form.set("image", image, image.name);
    if (requestId) form.set("id", requestId);
    setWorking(true);
    try {
      const endpoint = requestId
        ? "/api/admin/homepage/requests/manual"
        : "/api/admin/homepage/hero-cards/manual";
      const response = await fetch(endpoint, { method: "POST", body: form, cache: "no-store" });
      const result = await response.json().catch(() => ({})) as { card?: HomepageHeroCard; error?: string; errorKey?: "invalidLink" | "invalidTitle" | "invalidImage" | "publishFailed" };
      if (!response.ok) {
        setError(result.errorKey ? t(result.errorKey) : result.error || t("publishFailed"));
        return;
      }
      onSaved(result);
    } catch {
      setError(t("publishFailed"));
    } finally {
      setWorking(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-3 border-t border-zinc-200 pt-4 sm:grid-cols-2">
      <label htmlFor={englishId} className="text-sm font-medium text-zinc-800">
        {t("titleEn")}
        <input
          id={englishId}
          type="text"
          required
          maxLength={180}
          value={titleEn}
          onChange={(event) => setTitleEn(event.target.value)}
          disabled={working}
          className="mt-1 block min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-60"
        />
      </label>
      <label htmlFor={frenchId} className="text-sm font-medium text-zinc-800">
        {t("titleFr")}
        <input
          id={frenchId}
          type="text"
          maxLength={180}
          value={titleFr}
          onChange={(event) => setTitleFr(event.target.value)}
          disabled={working}
          className="mt-1 block min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-60"
        />
      </label>
      <label htmlFor={imageId} className="text-sm font-medium text-zinc-800 sm:col-span-2">
        {t("chooseImage")}
        <input
          id={imageId}
          type="file"
          required
          accept="image/jpeg,image/png,image/webp,image/avif"
          onChange={(event) => setImage(event.target.files?.[0] ?? null)}
          disabled={working}
          className="mt-1 block min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-60"
        />
      </label>
      {error && <p role="alert" className="text-sm font-medium text-red-700 sm:col-span-2">{error}</p>}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button type="submit" disabled={working} className="min-h-11 rounded-lg bg-[var(--primary)] px-4 text-sm font-semibold text-white hover:bg-orange-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2 disabled:opacity-60">
          {working ? t("publishing") : t("publish")}
        </button>
        <button type="button" disabled={working} onClick={onCancel} className="min-h-11 rounded-lg border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-60">
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
