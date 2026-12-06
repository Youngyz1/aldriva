"use client";

import { useState } from "react";
import { IconAlertCircle, IconLoader2, IconRefresh, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { HomepageHeroCard } from "@/lib/homepage-hero-cards";
import HomepageHeroManualForm from "@/components/admin/homepage/HomepageHeroManualForm";

type LinkPreview = { titleEn: string; titleFr: string; imageDataUrl: string };

export default function HomepageHeroCardManager({
  initialCards,
  cardsAvailable,
}: {
  initialCards: HomepageHeroCard[];
  cardsAvailable: boolean;
}) {
  return (
    <section aria-labelledby="homepage-hero-cards-title" className="space-y-5">
      <div>
        <h2 id="homepage-hero-cards-title" className="text-lg font-semibold text-zinc-950">Homepage hero cards</h2>
        <p className="mt-1 max-w-2xl text-sm text-zinc-600">Add a public page or image link. Refresh checks its share picture and title; Save publishes it.</p>
      </div>

      {!cardsAvailable && (
        <div className="flex gap-3 border-l-4 border-orange-600 bg-orange-50 px-4 py-3 text-sm text-orange-950">
          <IconAlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
          <p>The card table is not available yet. Review and apply <code>db/migration_307_homepage_hero_cards.sql</code> before saving cards.</p>
        </div>
      )}

      <div className="divide-y divide-zinc-200 border-y border-zinc-200">
        {Array.from({ length: 30 }, (_, index) => {
          const slot = index + 1;
          return (
            <HeroLinkSlot
              key={slot}
              slot={slot}
              initialCard={initialCards.find((card) => card.slot === slot) ?? null}
              disabled={!cardsAvailable}
            />
          );
        })}
      </div>
    </section>
  );
}

function HeroLinkSlot({
  slot,
  initialCard,
  disabled,
}: {
  slot: number;
  initialCard: HomepageHeroCard | null;
  disabled: boolean;
}) {
  const t = useTranslations("HomepageHeroManual");
  const [link, setLink] = useState(initialCard?.link_url ?? "");
  const [savedCard, setSavedCard] = useState(initialCard);
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [working, setWorking] = useState<"save" | "refresh" | "clear" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [manualFallbackAvailable, setManualFallbackAvailable] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

  const showingSavedLink = Boolean(savedCard && link.trim() === savedCard.link_url);
  const image = preview?.imageDataUrl ?? (showingSavedLink ? savedCard?.poster_url : "") ?? "";
  const title = preview?.titleEn ?? (showingSavedLink ? savedCard?.title_en : "") ?? "";
  const titleFr = preview?.titleFr ?? (showingSavedLink ? savedCard?.title_fr : "") ?? "";

  async function refresh() {
    setError("");
    setNotice("");
    if (!link.trim()) { setError("Enter a link to preview."); return; }
    setWorking("refresh");
    try {
      const response = await fetch("/api/admin/homepage/hero-cards/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ link }),
      });
      const result = await response.json() as LinkPreview & { error?: string; manualFallbackAvailable?: boolean };
      if (!response.ok) {
        setError(result.error ?? "Could not refresh this preview.");
        setManualFallbackAvailable(Boolean(result.manualFallbackAvailable));
        setManualOpen(false);
        return;
      }
      setPreview(result as LinkPreview);
      setManualFallbackAvailable(false);
      setManualOpen(false);
      setNotice("Preview refreshed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh this preview.");
      setManualFallbackAvailable(false);
    } finally {
      setWorking(null);
    }
  }

  async function save() {
    setError("");
    setNotice("");
    if (!link.trim()) { setError("Enter a link before saving."); return; }
    setWorking("save");
    try {
      const response = await fetch("/api/admin/homepage/hero-cards", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ slot, link }),
      });
      const result = await response.json() as { card?: HomepageHeroCard; error?: string; manualFallbackAvailable?: boolean };
      if (!response.ok || !result.card) {
        setError(result.error ?? "Could not save this card.");
        setManualFallbackAvailable(Boolean(result.manualFallbackAvailable));
        setManualOpen(false);
        return;
      }
      setSavedCard(result.card as HomepageHeroCard);
      setLink((result.card as HomepageHeroCard).link_url);
      setPreview(null);
      setManualFallbackAvailable(false);
      setManualOpen(false);
      setNotice("Card published.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this card.");
      setManualFallbackAvailable(false);
    } finally {
      setWorking(null);
    }
  }

  async function clear() {
    setError("");
    setNotice("");
    setWorking("clear");
    try {
      const response = await fetch(`/api/admin/homepage/hero-cards?slot=${slot}`, {
        method: "DELETE",
        cache: "no-store",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Could not clear this slot.");
      setSavedCard(null);
      setPreview(null);
      setManualFallbackAvailable(false);
      setManualOpen(false);
      setLink("");
      setNotice("Slot cleared.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not clear this slot.");
    } finally {
      setWorking(null);
    }
  }

  return (
    <div className="grid gap-4 py-5 lg:grid-cols-[minmax(220px,1fr)_minmax(240px,0.9fr)_auto] lg:items-center">
      <label htmlFor={`hero-link-${slot}`} className="text-sm font-semibold text-zinc-800">
        Slot {slot}
        <input
          id={`hero-link-${slot}`}
          type="text"
          inputMode="url"
          autoComplete="url"
          maxLength={2048}
          value={link}
          onChange={(event) => { setLink(event.target.value); setPreview(null); setNotice(""); setError(""); setManualFallbackAvailable(false); setManualOpen(false); }}
          placeholder="/events/example or https://…"
          disabled={disabled || working !== null}
          className="mt-1 block h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm font-normal text-zinc-900 outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-50"
        />
      </label>

      <div className="flex min-h-20 min-w-0 items-center gap-3" aria-live="polite">
        {image ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image} alt="" loading="lazy" className="h-20 w-28 shrink-0 rounded-lg border border-zinc-200 bg-zinc-100 object-cover" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="line-clamp-2 break-words text-sm font-semibold text-zinc-900">{title || "Untitled page"}</p>
                {showingSavedLink && isManualHeroPoster(savedCard?.poster_url) && <span className="rounded-full border border-zinc-300 px-2 py-0.5 text-xs font-semibold text-zinc-700">{t("manualLabel")}</span>}
              </div>
              {titleFr && titleFr !== title && <p lang="fr" className="mt-1 line-clamp-1 text-xs text-zinc-600">{titleFr}</p>}
            </div>
          </>
        ) : (
          <p className="text-sm text-zinc-500">No preview yet</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={disabled || working !== null} onClick={() => void save()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-4 text-sm font-semibold text-white hover:bg-orange-800 disabled:opacity-50">
          {working === "save" && <IconLoader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
          Save
        </button>
        <button type="button" disabled={disabled || working !== null} onClick={() => void refresh()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-zinc-300 px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50">
          {working === "refresh" ? <IconLoader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <IconRefresh aria-hidden="true" className="h-4 w-4" />}
          Refresh
        </button>
        <button type="button" disabled={disabled || working !== null} onClick={() => void clear()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-zinc-300 px-3 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50">
          {working === "clear" ? <IconLoader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <IconTrash aria-hidden="true" className="h-4 w-4" />}
          Clear
        </button>
      </div>

      {(error || notice) && <p role={error ? "alert" : "status"} className={`text-sm lg:col-span-3 ${error ? "font-medium text-red-700" : "text-emerald-700"}`}>{error || notice}</p>}
      {manualFallbackAvailable && !manualOpen && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-orange-600 pl-3 lg:col-span-3">
          <p className="max-w-2xl text-sm text-zinc-700">{t("fallbackPrompt")}</p>
          <button type="button" onClick={() => setManualOpen(true)} className="min-h-11 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]">
            {t("addPictureManually")}
          </button>
        </div>
      )}
      {manualFallbackAvailable && manualOpen && (
        <div className="lg:col-span-3">
          <HomepageHeroManualForm
            link={link}
            slot={slot}
            onCancel={() => setManualOpen(false)}
            onSaved={(result) => {
              setManualOpen(false);
              setManualFallbackAvailable(false);
              setError("");
              setPreview(null);
              if (result.card) {
                setSavedCard(result.card);
                setLink(result.card.link_url);
              }
              setNotice(t("published"));
            }}
          />
        </div>
      )}
    </div>
  );
}

function isManualHeroPoster(value: string | null | undefined) {
  if (!value) return false;
  try {
    const pathname = new URL(value, "https://admin.invalid").pathname;
    return pathname.includes("/homepage-hero/manual/") || /\/cms\/[^/]+\/manual\/[^/]+\.webp$/i.test(pathname);
  } catch {
    return false;
  }
}
