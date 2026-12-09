"use client";

import { PhotoGallery, type PhotoGalleryPhoto } from "@/components/shared/PhotoGallery";
import { useTranslations } from "next-intl";

/**
 * StoreProductGallery — product image gallery for site-local Store detail
 * pages. Renders every owner-supplied image (already validated with
 * safeImageSrc server-side): a main image plus thumbnail buttons when more
 * than one image exists. Single-image products render exactly as before.
 */
export function StoreProductGallery({
  photos,
  name,
  unavailableLabel,
}: {
  photos: readonly PhotoGalleryPhoto[];
  name: string;
  unavailableLabel: string;
}) {
  const mediaT = useTranslations("ItemMedia");
  if (photos.length === 0) {
    return (
      <div className="overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-neutral)]">
        <div className="flex aspect-square items-center justify-center px-8 text-center text-sm text-[var(--ps-muted)]">
          {unavailableLabel}
        </div>
      </div>
    );
  }

  return (
    <PhotoGallery
      photos={photos}
      accessibleName={mediaT("galleryTitle", { title: name })}
      labels={{
        galleryLabel: mediaT("galleryTitle", { title: name }),
        photoLabel: mediaT("photoCounterLabel"),
        previousPhoto: mediaT("previousGalleryPhoto"),
        nextPhoto: mediaT("nextGalleryPhoto"),
      }}
      aspectRatio="1 / 1"
      sizes="(max-width: 768px) 100vw, 50vw"
      classNames={{ frame: "rounded-xl border border-[var(--ps-border)] bg-[var(--ps-neutral)]", image: "object-cover" }}
    />
  );
}
