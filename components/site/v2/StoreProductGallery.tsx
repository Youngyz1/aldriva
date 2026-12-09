"use client";

import { PhotoGallery, type PhotoGalleryPhoto } from "@/components/shared/PhotoGallery";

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
  locale,
}: {
  photos: readonly PhotoGalleryPhoto[];
  name: string;
  unavailableLabel: string;
  locale: "en" | "fr";
}) {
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
      accessibleName={locale === "fr" ? `Photos de ${name}` : `${name} photos`}
      labels={locale === "fr"
        ? { galleryLabel: `Photos de ${name}`, photoLabel: "Photo {current} sur {total}", previousPhoto: "Photo précédente", nextPhoto: "Photo suivante" }
        : { galleryLabel: `${name} photos`, photoLabel: "Photo {current} of {total}", previousPhoto: "Previous photo", nextPhoto: "Next photo" }}
      aspectRatio="1 / 1"
      sizes="(max-width: 768px) 100vw, 50vw"
      classNames={{ frame: "rounded-xl border border-[var(--ps-border)] bg-[var(--ps-neutral)]", image: "object-cover" }}
    />
  );
}
