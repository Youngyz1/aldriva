"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import useEmblaCarousel from "embla-carousel-react";
import { IconArrowLeft, IconArrowRight } from "@tabler/icons-react";

import { cn } from "@/lib/utils";
import { safeImageSrc } from "@/lib/image-url";
import { getPhotoGalleryState } from "@/lib/photo-gallery-model.mjs";

export interface PhotoGalleryPhoto {
  id?: string;
  url: string;
  alt?: string | null;
  label?: string | null;
}

export interface PhotoGalleryLabels {
  galleryLabel: string;
  photoLabel: string;
  previousPhoto: string;
  nextPhoto: string;
}

export interface PhotoGalleryClassNames {
  root?: string;
  frame?: string;
  image?: string;
  label?: string;
  controls?: string;
  counter?: string;
  previousButton?: string;
  nextButton?: string;
  thumbnailViewport?: string;
  thumbnailTrack?: string;
  thumbnailButton?: string;
  activeThumbnailButton?: string;
  inactiveThumbnailButton?: string;
  thumbnailImage?: string;
}

function formatPhotoLabel(template: string, current: number, total: number) {
  return template
    .replace("{current}", String(current))
    .replace("{total}", String(total));
}

const controlClasses =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border bg-background text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none";

export function PhotoGallery({
  photos,
  accessibleName,
  labels,
  aspectRatio = "16 / 10",
  sizes = "(max-width: 768px) 100vw, 480px",
  classNames,
}: {
  photos: readonly PhotoGalleryPhoto[];
  accessibleName: string;
  labels: PhotoGalleryLabels;
  aspectRatio?: number | string;
  sizes?: string;
  classNames?: PhotoGalleryClassNames;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [mainViewportRef, mainApi] = useEmblaCarousel({ align: "start", loop: false });
  const [thumbnailViewportRef, thumbnailApi] = useEmblaCarousel({
    align: "start",
    containScroll: "trimSnaps",
    dragFree: true,
  });

  const safePhotos = useMemo(() => {
    const seen = new Set<string>();
    return photos.flatMap((photo, index) => {
      const url = safeImageSrc(photo.url);
      if (!url || seen.has(url)) return [];
      seen.add(url);
      return [{
        ...photo,
        url,
        key: photo.id ? `${photo.id}:${index}` : `${url}:${index}`,
      }];
    });
  }, [photos]);
  const galleryState = getPhotoGalleryState(safePhotos.length, selectedIndex);
  const activeIndex = galleryState.currentIndex;

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateReducedMotion = () => setReducedMotion(mediaQuery.matches);
    updateReducedMotion();
    mediaQuery.addEventListener("change", updateReducedMotion);
    return () => mediaQuery.removeEventListener("change", updateReducedMotion);
  }, []);

  const onSelect = useCallback((api: NonNullable<typeof mainApi>) => {
    const nextIndex = api.selectedScrollSnap();
    setSelectedIndex(nextIndex);
    setCanScrollPrev(api.canScrollPrev());
    setCanScrollNext(api.canScrollNext());
    thumbnailApi?.scrollTo(nextIndex, reducedMotion);
  }, [reducedMotion, thumbnailApi]);

  useEffect(() => {
    if (!mainApi) return;
    onSelect(mainApi);
    mainApi.on("select", onSelect);
    mainApi.on("reInit", onSelect);
    return () => {
      mainApi.off("select", onSelect);
      mainApi.off("reInit", onSelect);
    };
  }, [mainApi, onSelect]);

  useEffect(() => {
    if (!mainApi || safePhotos.length === 0) return;
    if (mainApi.selectedScrollSnap() >= safePhotos.length) {
      mainApi.scrollTo(safePhotos.length - 1, true);
    }
  }, [mainApi, safePhotos.length]);

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      mainApi?.scrollPrev(reducedMotion);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      mainApi?.scrollNext(reducedMotion);
    }
  }, [mainApi, reducedMotion]);

  if (!galleryState.hasPhotos) return null;

  const frameStyle = {
    aspectRatio: typeof aspectRatio === "number" ? String(aspectRatio) : aspectRatio,
  };

  return (
    <div
      role="region"
      aria-label={accessibleName}
      aria-roledescription="carousel"
      tabIndex={galleryState.hasNavigation ? 0 : undefined}
      onKeyDown={handleKeyDown}
      className={cn("min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", classNames?.root)}
    >
      <div ref={mainViewportRef} className="overflow-hidden rounded-xl">
        <div className="flex touch-pan-y">
          {safePhotos.map((photo, index) => (
            <div
              key={photo.key}
              role="group"
              aria-roledescription="slide"
              aria-label={formatPhotoLabel(labels.photoLabel, index + 1, safePhotos.length)}
              className="min-w-0 shrink-0 grow-0 basis-full"
            >
              <div
                className={cn("relative w-full overflow-hidden rounded-xl bg-muted", classNames?.frame)}
                style={frameStyle}
              >
                <Image
                  src={photo.url}
                  alt={photo.alt?.trim() || accessibleName}
                  fill
                  unoptimized
                  sizes={sizes}
                  loading={index === 0 ? "eager" : "lazy"}
                  draggable={false}
                  className={cn("object-cover", classNames?.image)}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {safePhotos[activeIndex]?.label ? (
        <p className={cn("mt-2 text-sm text-muted-foreground", classNames?.label)}>
          {safePhotos[activeIndex].label}
        </p>
      ) : null}

      {galleryState.hasNavigation ? (
        <>
          <div className={cn("mt-2 flex items-center justify-between gap-3", classNames?.controls)}>
            <span aria-live="polite" aria-atomic="true" className={cn("text-sm tabular-nums text-muted-foreground", classNames?.counter)}>
              {galleryState.counter}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                aria-label={labels.previousPhoto}
                disabled={!canScrollPrev}
                onClick={() => mainApi?.scrollPrev(reducedMotion)}
                className={cn(controlClasses, classNames?.previousButton)}
              >
                <IconArrowLeft aria-hidden="true" className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label={labels.nextPhoto}
                disabled={!canScrollNext}
                onClick={() => mainApi?.scrollNext(reducedMotion)}
                className={cn(controlClasses, classNames?.nextButton)}
              >
                <IconArrowRight aria-hidden="true" className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div
            ref={thumbnailViewportRef}
            role="group"
            aria-label={`${accessibleName} ${labels.galleryLabel}`}
            className={cn("mt-3 overflow-hidden px-1 py-1", classNames?.thumbnailViewport)}
          >
            <div className={cn("flex gap-2", classNames?.thumbnailTrack)}>
              {safePhotos.map((photo, index) => {
                const selected = index === activeIndex;
                return (
                  <div key={`thumbnail:${photo.key}`} className="min-w-0 shrink-0 grow-0 basis-auto">
                    <button
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      aria-label={formatPhotoLabel(labels.photoLabel, index + 1, safePhotos.length)}
                      onClick={() => mainApi?.scrollTo(index, reducedMotion)}
                      className={cn(
                        "relative block h-14 w-14 overflow-hidden rounded-lg border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none",
                        classNames?.thumbnailButton,
                        selected ? classNames?.activeThumbnailButton : classNames?.inactiveThumbnailButton,
                      )}
                    >
                      <Image
                        src={photo.url}
                        alt=""
                        fill
                        unoptimized
                        sizes="56px"
                        loading="lazy"
                        draggable={false}
                        aria-hidden="true"
                        className={cn("object-cover", classNames?.thumbnailImage)}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
