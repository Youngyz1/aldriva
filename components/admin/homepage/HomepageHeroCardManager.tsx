"use client";

import { useEffect, useRef, useState } from "react";
import { IconAlertCircle, IconLoader2, IconPhoto, IconTrash, IconUpload } from "@tabler/icons-react";
import { HomepageHeroPreview } from "@/components/homepage/HomepageHero";
import { useImageUpload } from "@/hooks/use-image-upload";
import { MAX_PUBLIC_MEDIA_BYTES, PUBLIC_MEDIA_TYPES } from "@/lib/media/constants";
import { uploadPublicMedia } from "@/lib/media/upload-public-media";
import { VIDEO_MAGIC_HEAD_BYTES, validateVideoMagicBytes } from "@/lib/video-validation";
import type { HomepageHeroCard, HeroCardKind } from "@/lib/homepage-hero-cards";

type CardDraft = HomepageHeroCard;
type LiveRecord = { id: string; label: string; href: string; event_date?: string | null; city?: string | null };

function emptyCard(slot: number): CardDraft {
  return {
    id: `draft-${slot}`, slot, kind: "media", record_id: null,
    title_en: "", title_fr: "", alt_text_en: "", alt_text_fr: "",
    poster_url: "", video_url: null, link_url: "", is_active: false,
    starts_at: null, ends_at: null,
  };
}

function toLocalDateTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

async function readDuration(file: File): Promise<number> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.onloadedmetadata = () => resolve(video.duration);
      video.onerror = () => reject(new Error("Could not read video duration."));
      video.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function HomepageHeroCardManager({
  initialCards,
  cardsAvailable,
  initialShowStatsStrip,
}: {
  initialCards: HomepageHeroCard[];
  cardsAvailable: boolean;
  initialShowStatsStrip: boolean;
}) {
  const [cards, setCards] = useState<CardDraft[]>(() =>
    Array.from({ length: 10 }, (_, index) => initialCards.find((card) => card.slot === index + 1) ?? emptyCard(index + 1))
  );
  const [showStats, setShowStats] = useState(initialShowStatsStrip);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const updateCard = (slot: number, patch: Partial<CardDraft>) => {
    setCards((current) => current.map((card) => card.slot === slot ? { ...card, ...patch } : card));
  };

  async function saveStatsToggle(nextValue: boolean) {
    setShowStats(nextValue);
    setError("");
    const response = await fetch("/api/admin/homepage/settings", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: [{ key: "homepage_show_stats_strip", value: String(nextValue) }] }),
    });
    if (!response.ok) {
      setShowStats(!nextValue);
      setError("Could not save the stats strip setting.");
    } else {
      setNotice("Stats strip setting saved.");
    }
  }

  const previewCards = cards.filter((card) => card.is_active && card.poster_url && card.link_url);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-zinc-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-zinc-950">Homepage hero cards</h2>
          <p className="mt-1 max-w-2xl text-sm text-zinc-600">Manage up to ten cards around the center wordmark. Linked records are checked again before they appear publicly.</p>
        </div>
        <label className="inline-flex min-h-11 items-center gap-3 text-sm font-semibold text-zinc-800">
          <input type="checkbox" checked={showStats} onChange={(event) => void saveStatsToggle(event.target.checked)} className="h-4 w-4 rounded border-zinc-300 accent-orange-700" />
          Show legacy stats strip
        </label>
      </div>

      {!cardsAvailable && (
        <div className="flex gap-3 border-l-4 border-orange-600 bg-orange-50 px-4 py-3 text-sm text-orange-950">
          <IconAlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
          <p>The card table is not available yet. Review and apply <code>db/migration_297_homepage_hero_cards.sql</code> before saving cards.</p>
        </div>
      )}
      {notice && <p role="status" className="text-sm font-medium text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(420px,1fr)]">
        <div className="divide-y divide-zinc-200 border-y border-zinc-200">
          {cards.map((card) => (
            <HeroCardSlotEditor key={card.slot} card={card} disabled={!cardsAvailable} onChange={(patch) => updateCard(card.slot, patch)} onSaved={(saved) => {
              updateCard(card.slot, saved);
              setNotice(`Slot ${card.slot} saved.`);
            }} onError={setError} onClear={async () => {
              const response = await fetch(`/api/admin/homepage/hero-cards?slot=${card.slot}`, { method: "DELETE" });
              if (!response.ok) setError("Could not clear this slot.");
              else { updateCard(card.slot, emptyCard(card.slot)); setNotice(`Slot ${card.slot} cleared.`); }
            }} />
          ))}
        </div>
        <div className="space-y-3 xl:sticky xl:top-6 xl:self-start">
          <h3 className="text-sm font-semibold text-zinc-900">Live component preview</h3>
          <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
            <HomepageHeroPreview cards={previewCards} />
          </div>
          <p className="text-xs leading-5 text-zinc-500">The public ring requires at least three eligible active cards. The preview uses the same wordmark, stage, positions, and card renderer as the homepage.</p>
        </div>
      </div>
    </div>
  );
}

function HeroCardSlotEditor({
  card,
  disabled,
  onChange,
  onSaved,
  onError,
  onClear,
}: {
  card: CardDraft;
  disabled: boolean;
  onChange: (patch: Partial<CardDraft>) => void;
  onSaved: (card: CardDraft) => void;
  onError: (message: string) => void;
  onClear: () => void;
}) {
  const [search, setSearch] = useState("");
  const [records, setRecords] = useState<LiveRecord[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [videoWarning, setVideoWarning] = useState("");
  const [durationNote, setDurationNote] = useState("");
  const videoInputRef = useRef<HTMLInputElement>(null);
  const { uploading, progress, fileInputRef, triggerUpload, handleFileChange } = useImageUpload({
    bucket: null,
    folder: `homepage-hero/${card.slot}`,
    maxOriginalBytes: MAX_PUBLIC_MEDIA_BYTES,
    allowedTypes: PUBLIC_MEDIA_TYPES,
    upload: (file, onProgress) => uploadPublicMedia(file, "cms", {}, onProgress),
    onSuccess: (url) => { onError(""); onChange({ poster_url: url }); },
    onError,
  });

  useEffect(() => {
    if (card.kind === "media" || search.length < 2) { setRecords([]); return; }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const response = await fetch(`/api/admin/homepage/hero-card-records?kind=${card.kind}&q=${encodeURIComponent(search)}`);
        const body = await response.json();
        setRecords(response.ok ? (body.records ?? []) : []);
      } catch { setRecords([]); }
      finally { setSearching(false); }
    }, 300);
    return () => clearTimeout(timer);
  }, [card.kind, search]);

  async function uploadVideo(file?: File) {
    if (!file) return;
    onError("");
    setVideoWarning(file.size > 1024 * 1024 ? "This video is over 1 MB; keep it short for a fast first load." : "");
    setDurationNote("");
    if (file.size > 3 * 1024 * 1024) { onError("Hero videos are limited to 3 MB."); return; }
    const head = new Uint8Array(await file.slice(0, VIDEO_MAGIC_HEAD_BYTES).arrayBuffer());
    const validation = validateVideoMagicBytes(head, file.size, 3 * 1024 * 1024);
    if (!validation.valid || !["video/mp4", "video/webm"].includes(validation.mimeType ?? "")) {
      onError(validation.error ?? "Choose an MP4 or WebM video under 3 MB.");
      return;
    }
    let durationSeconds = 0;
    try {
      const duration = await readDuration(file);
      if (!Number.isFinite(duration) || duration > 6) { onError("Hero videos must be 6 seconds or shorter."); return; }
      durationSeconds = duration;
      setDurationNote(`${duration.toFixed(1)} seconds`);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not read video duration.");
      return;
    }
    setUploadingVideo(true);
    try {
      const body = new FormData();
      body.set("slot", String(card.slot));
      body.set("video", file);
      body.set("durationSeconds", String(durationSeconds));
      const response = await fetch("/api/admin/homepage/hero-video", { method: "POST", body });
      const result = await response.json();
      if (!response.ok || typeof result.videoUrl !== "string") throw new Error(result.error ?? "Video upload failed.");
      onChange({ video_url: result.videoUrl });
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Video upload failed.");
    } finally {
      setUploadingVideo(false);
      if (videoInputRef.current) videoInputRef.current.value = "";
    }
  }

  async function save() {
    onError("");
    if (!card.title_en.trim() || !card.title_fr.trim() || !card.alt_text_en.trim() || !card.alt_text_fr.trim() || !card.poster_url.trim() || !card.link_url.trim()) {
      onError("Each card needs English and French titles, alt text, a poster, and a link.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/admin/homepage/hero-cards", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...card, starts_at: card.starts_at ? new Date(card.starts_at).toISOString() : null, ends_at: card.ends_at ? new Date(card.ends_at).toISOString() : null }),
      });
      const result = await response.json();
      if (!response.ok || !result.card) throw new Error(result.error ?? "Could not save card.");
      onSaved(result.card as CardDraft);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not save card.");
    } finally { setSaving(false); }
  }

  const changeKind = (kind: HeroCardKind) => onChange({ kind, record_id: kind === "media" ? null : "", link_url: kind === "media" ? card.link_url : "" });
  const selectedLabel = card.record_id && card.kind !== "media" ? (records.find((item) => item.id === card.record_id)?.label ?? `Selected record ${card.record_id.slice(0, 8)}…`) : "";

  return (
    <details className="group py-3" open={card.slot === 1}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-sm font-semibold text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-100 text-xs font-bold text-zinc-700">{card.slot}</span>
        <span className="min-w-0 flex-1 truncate">{card.title_en || `Card slot ${card.slot}`}</span>
        <span className={card.is_active ? "text-xs text-emerald-700" : "text-xs text-zinc-500"}>{card.is_active ? "Active" : "Inactive"}</span>
        <span aria-hidden="true" className="text-zinc-500 group-open:rotate-180">⌄</span>
      </summary>
      <div className="grid gap-4 pt-4 sm:grid-cols-2">
        <label className="text-sm font-medium text-zinc-700">Card type
          <select value={card.kind} disabled={disabled} onChange={(event) => changeKind(event.target.value as HeroCardKind)} className="mt-1 block h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700">
            <option value="media">Standalone media</option><option value="event">Event</option><option value="fundraiser">Fundraiser</option><option value="business">Business</option>
          </select>
        </label>
        {card.kind !== "media" && (
          <div className="space-y-2 text-sm font-medium text-zinc-700 sm:col-span-2">
            <label htmlFor={`record-search-${card.slot}`}>Search eligible {card.kind} records</label>
            {selectedLabel && <p className="text-xs text-emerald-700">Selected: {selectedLabel}</p>}
            <input id={`record-search-${card.slot}`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Type at least two characters" disabled={disabled} className="block h-11 w-full rounded-lg border border-zinc-300 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700" />
            {searching && <p className="text-xs text-zinc-500">Searching…</p>}
            {records.length > 0 && <ul className="max-h-40 divide-y divide-zinc-200 overflow-y-auto border border-zinc-200">{records.map((record) => <li key={record.id}><button type="button" onClick={() => { onChange({ record_id: record.id, link_url: record.href }); setSearch(record.label); setRecords([]); }} className="min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-700">{record.label}</button></li>)}</ul>}
          </div>
        )}
        <label className="text-sm font-medium text-zinc-700">English title *
          <input value={card.title_en} onChange={(event) => onChange({ title_en: event.target.value })} maxLength={180} className="mt-1 block h-11 w-full rounded-lg border border-zinc-300 px-3 text-sm" />
        </label>
        <label className="text-sm font-medium text-zinc-700">French title *
          <input value={card.title_fr} onChange={(event) => onChange({ title_fr: event.target.value })} maxLength={180} className="mt-1 block h-11 w-full rounded-lg border border-zinc-300 px-3 text-sm" />
        </label>
        <label className="text-sm font-medium text-zinc-700">English alt text *
          <input value={card.alt_text_en} onChange={(event) => onChange({ alt_text_en: event.target.value })} maxLength={240} className="mt-1 block h-11 w-full rounded-lg border border-zinc-300 px-3 text-sm" />
        </label>
        <label className="text-sm font-medium text-zinc-700">French alt text *
          <input value={card.alt_text_fr} onChange={(event) => onChange({ alt_text_fr: event.target.value })} maxLength={240} className="mt-1 block h-11 w-full rounded-lg border border-zinc-300 px-3 text-sm" />
        </label>
        <div className="space-y-2 text-sm font-medium text-zinc-700 sm:col-span-2">
          <span>Poster image *</span>
          <div className="flex flex-wrap items-center gap-3">
            {card.poster_url ? <img src={card.poster_url} alt="" className="h-16 w-14 rounded-lg border border-zinc-200 object-cover" /> : <span className="flex h-16 w-14 items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-zinc-50"><IconPhoto aria-hidden="true" className="h-5 w-5 text-zinc-400" /></span>}
            <button type="button" disabled={disabled || uploading} onClick={triggerUpload} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-300 px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"><IconUpload aria-hidden="true" className="h-4 w-4" />{uploading ? `Uploading ${progress?.percent ?? 0}%` : "Upload poster"}</button>
            {card.poster_url && <button type="button" onClick={() => onChange({ poster_url: "" })} className="inline-flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-zinc-600 hover:text-red-700"><IconTrash aria-hidden="true" className="h-4 w-4" />Remove</button>}
            <input ref={fileInputRef} type="file" accept={PUBLIC_MEDIA_TYPES.join(",")} onChange={handleFileChange} className="hidden" />
          </div>
          <p className="text-xs leading-5 text-zinc-500">CMS media upload. Prefer a WebP poster sized for this card; target 40 KB or less.</p>
        </div>
        <label className="text-sm font-medium text-zinc-700 sm:col-span-2">Link URL *
          <input value={card.link_url} onChange={(event) => onChange({ link_url: event.target.value })} placeholder="/events/example" className="mt-1 block h-11 w-full rounded-lg border border-zinc-300 px-3 text-sm" />
        </label>
        <div className="space-y-2 text-sm font-medium text-zinc-700 sm:col-span-2">
          <span>Optional video (MP4 or WebM)</span>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={disabled || uploadingVideo} onClick={() => videoInputRef.current?.click()} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-300 px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50">
              {uploadingVideo ? <IconLoader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <IconUpload aria-hidden="true" className="h-4 w-4" />}
              {uploadingVideo ? "Uploading…" : card.video_url ? "Replace video" : "Upload video"}
            </button>
            <input ref={videoInputRef} type="file" accept="video/mp4,video/webm" onChange={(event) => void uploadVideo(event.target.files?.[0])} className="hidden" />
            {card.video_url && <button type="button" onClick={() => onChange({ video_url: null })} className="inline-flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-zinc-600 hover:text-red-700"><IconTrash aria-hidden="true" className="h-4 w-4" />Remove</button>}
          </div>
          <p className="text-xs leading-5 text-zinc-500">Maximum 3 MB and 6 seconds. The video loads only when its card is focused. {durationNote}</p>
          {videoWarning && <p className="text-xs font-semibold text-amber-800">{videoWarning}</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 sm:col-span-2">
          <label className="text-sm font-medium text-zinc-700">Starts at (optional)
            <input type="datetime-local" value={toLocalDateTime(card.starts_at)} onChange={(event) => onChange({ starts_at: event.target.value || null })} className="mt-1 block h-11 w-full rounded-lg border border-zinc-300 px-3 text-sm" />
          </label>
          <label className="text-sm font-medium text-zinc-700">Ends at (optional)
            <input type="datetime-local" value={toLocalDateTime(card.ends_at)} onChange={(event) => onChange({ ends_at: event.target.value || null })} className="mt-1 block h-11 w-full rounded-lg border border-zinc-300 px-3 text-sm" />
          </label>
        </div>
        <label className="inline-flex min-h-11 items-center gap-3 text-sm font-semibold text-zinc-800 sm:col-span-2">
          <input type="checkbox" checked={card.is_active} onChange={(event) => onChange({ is_active: event.target.checked })} className="h-4 w-4 rounded border-zinc-300 accent-orange-700" />Active when scheduled and eligible
        </label>
        <div className="flex flex-wrap gap-3 sm:col-span-2">
          <button type="button" disabled={disabled || saving || uploading || uploadingVideo} onClick={() => void save()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-5 text-sm font-semibold text-white hover:bg-orange-800 disabled:opacity-50">
            {saving && <IconLoader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}{saving ? "Saving…" : "Save card"}
          </button>
          <button type="button" disabled={disabled} onClick={() => void onClear()} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-300 px-4 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"><IconTrash aria-hidden="true" className="h-4 w-4" />Clear slot</button>
        </div>
      </div>
    </details>
  );
}
