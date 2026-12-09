import { validateRentalCategoryPhotoUrls } from "@/lib/rental-category-photos.mjs";
import { validateRentalPhotoDetails, type RentalPhotoDetails } from "@/lib/rental-photo-details.mjs";

export function validateItemPhotoList(value: unknown):
  | { valid: true; urls: string[] }
  | { valid: false; error: `photo_list_${string}` } {
  const result = validateRentalCategoryPhotoUrls(value, process.env.NEXT_PUBLIC_MEDIA_BASE_URL);
  if (!result.valid) return { valid: false, error: `photo_list_${result.error}` };
  return result;
}

export function validateItemPhotoMetadata(value: unknown, photoUrls: readonly string[]):
  | { valid: true; details: Record<string, RentalPhotoDetails> }
  | { valid: false; error: `photo_details_${string}` } {
  const result = validateRentalPhotoDetails(value, photoUrls);
  if (!result.valid) return { valid: false, error: `photo_details_${result.error}` };
  return result;
}
