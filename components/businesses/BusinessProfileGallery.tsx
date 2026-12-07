"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { BusinessGalleryPhoto } from "@/lib/business-profile-details.mjs";

type Props = {
  photos: BusinessGalleryPhoto[];
  labels: {
    title: string;
    viewerTitle: string;
    close: string;
    previous: string;
    next: string;
    position: string;
  };
};

export function BusinessProfileGallery({ photos, labels }: Props) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (activeIndex === null) {
      if (dialog?.open) dialog.close();
      return;
    }
    if (dialog && !dialog.open) {
      dialog.showModal();
      closeButtonRef.current?.focus();
    }
  }, [activeIndex]);

  if (photos.length === 0) return null;
  const activePhoto = activeIndex === null ? null : photos[activeIndex];

  function openViewer(index: number, opener: HTMLButtonElement) {
    openerRef.current = opener;
    setActiveIndex(index);
  }

  function closeViewer() {
    if (dialogRef.current?.open) dialogRef.current.close();
    setActiveIndex(null);
    window.requestAnimationFrame(() => openerRef.current?.focus());
  }

  function handleDialogKeyDown(event: React.KeyboardEvent<HTMLDialogElement>) {
    if (activeIndex === null || photos.length < 2) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIndex((activeIndex + 1) % photos.length);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setActiveIndex((activeIndex - 1 + photos.length) % photos.length);
    }
  }

  return (
    <>
      <section aria-labelledby="business-gallery-heading" className="border-t border-zinc-200 pt-7">
        <h2 id="business-gallery-heading" className="text-xl font-bold tracking-tight text-zinc-950">{labels.title}</h2>
        <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((photo, index) => (
            <li key={photo.url + ":" + index}>
              <button
                type="button"
                onClick={(event) => openViewer(index, event.currentTarget)}
                aria-label={photo.alt}
                className="relative block aspect-[4/3] min-h-11 w-full overflow-hidden rounded-xl bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600 focus-visible:ring-offset-2"
              >
                <Image src={photo.url} alt={photo.alt} fill unoptimized sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw" className="object-cover" loading="lazy" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <dialog
        ref={dialogRef}
        aria-label={labels.viewerTitle}
        onCancel={(event) => {
          event.preventDefault();
          closeViewer();
        }}
        onKeyDown={handleDialogKeyDown}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeViewer();
        }}
        className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-5xl rounded-xl bg-zinc-950 p-4 text-white backdrop:bg-black/80 sm:p-6"
      >
        {activePhoto && activeIndex !== null && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-lg font-bold">{labels.viewerTitle}</h2>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={closeViewer}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-white/40 text-sm font-semibold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                {labels.close}
              </button>
            </div>
            <div className="relative mx-auto h-[min(70vh,44rem)] w-full max-w-4xl">
              <Image src={activePhoto.url} alt={activePhoto.alt} fill unoptimized sizes="(max-width: 768px) 100vw, 80vw" className="object-contain" />
            </div>
            <div className="flex items-center justify-between gap-3">
              {photos.length > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveIndex((activeIndex - 1 + photos.length) % photos.length)}
                    className="min-h-11 rounded-xl border border-white/40 px-4 text-sm font-semibold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    {labels.previous}
                  </button>
                  <p aria-live="polite" className="text-sm text-zinc-200">
                    {labels.position.replace("{current}", String(activeIndex + 1)).replace("{total}", String(photos.length))}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveIndex((activeIndex + 1) % photos.length)}
                    className="min-h-11 rounded-xl border border-white/40 px-4 text-sm font-semibold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    {labels.next}
                  </button>
                </>
              ) : (
                <span aria-live="polite" className="text-sm text-zinc-200">
                  {labels.position.replace("{current}", "1").replace("{total}", "1")}
                </span>
              )}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
