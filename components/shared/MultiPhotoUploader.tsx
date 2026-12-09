"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import Image from "next/image";
import { IconArrowDown, IconArrowUp, IconPhoto, IconTrash } from "@tabler/icons-react";
import {
  ImageUploaderMultiple,
  type ImageUploaderMultipleMessages,
} from "@/components/shared/ImageUploader";
import { safeImageSrc } from "@/lib/image-url";
import { pruneRentalPhotoDetails, RENTAL_PHOTO_LIMITS, type RentalPhotoDetails } from "@/lib/rental-photo-details.mjs";

export interface MultiPhotoUploaderMessages {
  label: string;
  addPhotos: string;
  hint: string;
  keyboardHint: string;
  count: (count: number, max: number) => string;
  cover: string;
  photoAlt: (index: number) => string;
  moveUp: (index: number) => string;
  moveDown: (index: number) => string;
  remove: (index: number) => string;
  tooMany: string;
  duplicate: string;
  moved: (index: number) => string;
  removed: string;
  upload: ImageUploaderMultipleMessages;
  details?: {
    label: string;
    description: string;
    alt: string;
  };
}

export interface MultiPhotoUploaderProps {
  value: string[];
  onChange: (urls: string[]) => void;
  bucket: string;
  folder: string;
  messages: MultiPhotoUploaderMessages;
  details?: Record<string, RentalPhotoDetails>;
  onDetailsChange?: (details: Record<string, RentalPhotoDetails>) => void;
  maxPhotos?: number;
  disabled?: boolean;
}

export function MultiPhotoUploader({
  value,
  onChange,
  bucket,
  folder,
  messages,
  details = {},
  onDetailsChange,
  maxPhotos = 8,
  disabled = false,
}: MultiPhotoUploaderProps) {
  const urlsRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const detailsRef = useRef(details);
  const onDetailsChangeRef = useRef(onDetailsChange);
  const id = useId();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    urlsRef.current = value;
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    detailsRef.current = details;
  }, [details]);

  useEffect(() => {
    onDetailsChangeRef.current = onDetailsChange;
  }, [onDetailsChange]);

  const update = (next: string[]) => {
    urlsRef.current = next;
    onChangeRef.current(next);
    const pruned = pruneRentalPhotoDetails(detailsRef.current, next);
    detailsRef.current = pruned;
    onDetailsChangeRef.current?.(pruned);
    setError(null);
  };

  const updateDetail = (url: string, key: keyof RentalPhotoDetails, nextValue: string) => {
    const next = { ...detailsRef.current };
    const fields = { ...(next[url] || {}) };
    if (nextValue) fields[key] = nextValue;
    else delete fields[key];
    if (Object.keys(fields).length) next[url] = fields;
    else delete next[url];
    detailsRef.current = next;
    onDetailsChangeRef.current?.(next);
  };

  const handleUploaded = (url: string) => {
    const current = urlsRef.current;
    if (current.includes(url)) {
      setError(messages.duplicate);
      return;
    }
    if (current.length >= maxPhotos) {
      setError(messages.tooMany);
      return;
    }
    update([...current, url]);
  };

  const move = (from: number, to: number) => {
    const current = urlsRef.current;
    if (to < 0 || to >= current.length || from < 0 || from >= current.length) return;
    const next = [...current];
    const [photo] = next.splice(from, 1);
    next.splice(to, 0, photo);
    update(next);
    setAnnouncement(messages.moved(to + 1));
  };

  const handlePhotoKeyDown = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (event.target !== event.currentTarget || !event.altKey) return;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      move(index, index - 1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      move(index, index + 1);
    }
  };

  const remaining = Math.max(0, maxPhotos - value.length);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{messages.label}</p>
          <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">{messages.count(value.length, maxPhotos)}</p>
        </div>
        <IconPhoto className="h-5 w-5 text-zinc-500" aria-hidden="true" />
      </div>

      {value.length > 0 && (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label={messages.label}>
          {value.map((url, index) => {
            const safeUrl = safeImageSrc(url);
            return (
            <li
              key={`${url}-${index}`}
              tabIndex={0}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              onKeyDown={(event) => handlePhotoKeyDown(event, index)}
              className="flex min-w-0 flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:border-zinc-700 dark:bg-zinc-900"
            >
              <div className="flex min-w-0 items-center gap-3">
              {safeUrl ? (
                <Image
                  src={safeUrl}
                  alt={messages.photoAlt(index + 1)}
                  width={64}
                  height={64}
                  unoptimized
                  className="h-16 w-16 shrink-0 rounded-lg border border-zinc-200 object-cover dark:border-zinc-700"
                />
              ) : (
                <div
                  role="img"
                  aria-label={messages.photoAlt(index + 1)}
                  className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-100 text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800"
                >
                  <IconPhoto className="h-5 w-5" aria-hidden="true" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  {messages.photoAlt(index + 1)}
                </p>
                {index === 0 && (
                  <span className="mt-1 inline-flex min-h-6 items-center rounded-md bg-brand-50 px-2 text-xs font-semibold text-brand-800 dark:bg-brand-950 dark:text-brand-200">
                    {messages.cover}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={disabled || index === 0}
                  aria-label={messages.moveUp(index + 1)}
                  onClick={() => move(index, index - 1)}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <IconArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={disabled || index === value.length - 1}
                  aria-label={messages.moveDown(index + 1)}
                  onClick={() => move(index, index + 1)}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <IconArrowDown className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={messages.remove(index + 1)}
                  onClick={() => {
                    update(urlsRef.current.filter((_, itemIndex) => itemIndex !== index));
                    setAnnouncement(messages.removed);
                  }}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-zinc-700 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <IconTrash className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              </div>
              {messages.details && onDetailsChange && (
                <div className="grid min-w-0 grid-cols-1 gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800 sm:grid-cols-2">
                  <label className="min-w-0 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {messages.details.label}
                    <input
                      id={`${id}-photo-${index}-label`}
                      value={details[url]?.label || ""}
                      maxLength={RENTAL_PHOTO_LIMITS.label}
                      disabled={disabled}
                      onChange={(event) => updateDetail(url, "label", event.target.value)}
                      className="mt-1 min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-zinc-700"
                    />
                  </label>
                  <label className="min-w-0 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {messages.details.alt}
                    <input
                      id={`${id}-photo-${index}-alt`}
                      value={details[url]?.alt || ""}
                      maxLength={RENTAL_PHOTO_LIMITS.alt}
                      disabled={disabled}
                      onChange={(event) => updateDetail(url, "alt", event.target.value)}
                      className="mt-1 min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-zinc-700"
                    />
                  </label>
                  <label className="min-w-0 text-xs font-medium text-zinc-700 dark:text-zinc-300 sm:col-span-2">
                    {messages.details.description}
                    <textarea
                      id={`${id}-photo-${index}-description`}
                      value={details[url]?.description || ""}
                      maxLength={RENTAL_PHOTO_LIMITS.description}
                      disabled={disabled}
                      rows={2}
                      onChange={(event) => updateDetail(url, "description", event.target.value)}
                      className="mt-1 min-h-11 w-full min-w-0 resize-y rounded-lg border border-zinc-300 bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-zinc-700"
                    />
                  </label>
                </div>
              )}
            </li>
            );
          })}
        </ul>
      )}

      <p className="text-sm text-zinc-600 dark:text-zinc-400">{messages.hint}</p>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{messages.keyboardHint}</p>
      {error && <p className="text-sm font-medium text-red-700 dark:text-red-300" role="alert">{error}</p>}
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>

      <ImageUploaderMultiple
        bucket={bucket}
        folder={folder}
        maxFiles={remaining}
        label={messages.addPhotos}
        disabled={disabled || uploading || remaining === 0}
        messages={messages.upload}
        onUploaded={handleUploaded}
        onBusyChange={setUploading}
      />
    </div>
  );
}
