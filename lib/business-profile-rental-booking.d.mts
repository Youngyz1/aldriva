export function resolveBusinessRentalBookingAvailability(input: {
  businessIsPublic: boolean;
  hasOrganizer: boolean;
  isRentalBusiness: boolean;
  settingsAvailable: boolean;
  categories: readonly unknown[];
}):
  | { state: "not_found" }
  | { state: "unavailable"; reason: "disabled" | "settings" | "categories" }
  | { state: "ready" };

export function filterBusinessRentalCategories<T extends { businessId?: string | null; isActive?: boolean | null; is_active?: boolean | null }>(
  categories: readonly T[] | null | undefined,
  businessId: string | null | undefined,
): T[];

export function getInitialRentalCategoryId<T extends { id: string }>(
  requestedCategoryId: string | null | undefined,
  categories: readonly T[] | null | undefined,
): string;

export interface VehicleCategoryPreviewInput {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  photoUrl?: unknown;
  photo_url?: unknown;
  photos?: unknown;
  photoUrls?: unknown;
  photo_urls?: unknown;
  images?: unknown;
  imageUrls?: unknown;
  image_urls?: unknown;
  dailyRate?: unknown;
  daily_rate?: unknown;
  depositAmount?: unknown;
  deposit_amount?: unknown;
  currency?: unknown;
  specs?: unknown;
}

export interface VehicleCategoryPreview {
  id: string | null;
  name: string;
  description: string | null;
  photos: string[];
  specs: Array<{ key: string; value: string | number | boolean }>;
  dailyRate: number | null;
  depositAmount: number | null;
  currency: string | null;
}

export function mapVehicleCategoryPreview(
  category: VehicleCategoryPreviewInput | null | undefined,
): VehicleCategoryPreview | null;
