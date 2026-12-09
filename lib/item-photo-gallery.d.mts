export interface ItemPhotoDetails {
  label?: string;
  description?: string;
  alt?: string;
}

export function buildPublicItemPhotoUrls(
  photoList: unknown,
  coverUrl?: unknown,
  options?: { coverFirst?: boolean; mediaBaseUrl?: string | null }
): string[];
export function buildPublicItemPhotoDetails(
  value: unknown,
  photoUrls: readonly string[]
): Record<string, ItemPhotoDetails>;
export function buildPhotoGalleryPhotos(
  photoUrls: readonly string[],
  photoDetails: unknown,
  fallbackAlt: string
): Array<{ url: string; alt: string; label: string | null }>;
