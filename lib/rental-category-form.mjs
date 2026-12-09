import { getRentalCategoryInitialPhotoUrls } from "./rental-category-photos.mjs";
import { pruneRentalPhotoDetails } from "./rental-photo-details.mjs";

/**
 * Build the initial/reset values for the category dialog from the selected
 * category. The dialog stays mounted while closed, so callers must apply
 * these values again whenever a category is opened for editing.
 *
 * @param {{
 *   name?: unknown;
 *   description?: unknown;
 *   daily_rate?: unknown;
 *   weekly_rate?: unknown;
 *   deposit_amount?: unknown;
 *   currency?: unknown;
 *   specs?: unknown;
 *   photo_urls?: unknown;
 *   photo_url?: unknown;
 *   photo_details?: unknown;
 * } | null | undefined} category
 */
export function getRentalCategoryFormInitialValues(category) {
  const specs = category?.specs && typeof category.specs === "object" ? category.specs : {};
  const hasCategory = Boolean(category);
  const photoUrls = getRentalCategoryInitialPhotoUrls(category);

  return {
    name: typeof category?.name === "string" ? category.name : "",
    description: typeof category?.description === "string" ? category.description : "",
    dailyRate: hasCategory && category.daily_rate != null ? String(category.daily_rate) : "",
    weeklyRate: category?.weekly_rate != null ? String(category.weekly_rate) : "",
    depositAmount: hasCategory && category.deposit_amount != null ? String(category.deposit_amount) : "0",
    currency: typeof category?.currency === "string" && category.currency ? category.currency : "USD",
    seats: specs.seats != null ? Number(specs.seats) : 5,
    transmission: specs.transmission === "manual" ? "manual" : "automatic",
    doors: specs.doors != null ? Number(specs.doors) : 4,
    luggage: specs.luggage != null ? Number(specs.luggage) : 2,
    ac: specs.ac !== undefined ? Boolean(specs.ac) : true,
    photoUrls,
    photoDetails: pruneRentalPhotoDetails(category?.photo_details, photoUrls),
  };
}
