export type RentalCategoryPhotoError = "too_many" | "duplicate" | "invalid_url";
export type RentalCategoryPhotoValidation =
  | { valid: true; urls: string[] }
  | { valid: false; error: RentalCategoryPhotoError };

export const RENTAL_CATEGORY_PHOTO_LIMIT: 8;
export function validateRentalCategoryPhotoUrls(
  value: unknown,
  mediaBaseUrl?: string | null
): RentalCategoryPhotoValidation;
export function getRentalCategoryInitialPhotoUrls(category?: {
  photo_urls?: unknown;
  photo_url?: unknown;
} | null): string[];
export function buildRentalCategoryPhotoUrls(category?: {
  photo_urls?: unknown;
  photo_url?: unknown;
} | null): string[];
export function buildRentalCategoryPhotoFields(urls: string[]): {
  photo_urls: string[];
  photo_url: string | null;
};
