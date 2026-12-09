export interface RentalCategoryFormInitialValues {
  name: string;
  description: string;
  dailyRate: string;
  weeklyRate: string;
  depositAmount: string;
  currency: string;
  seats: number;
  transmission: "automatic" | "manual";
  doors: number;
  luggage: number;
  ac: boolean;
  photoUrls: string[];
  photoDetails: Record<string, import("./rental-photo-details.mjs").RentalPhotoDetails>;
}

export function getRentalCategoryFormInitialValues(category?: {
  name?: string | null;
  description?: string | null;
  daily_rate?: number | null;
  weekly_rate?: number | null;
  deposit_amount?: number | null;
  currency?: string | null;
  specs?: {
    seats?: number | null;
    transmission?: string | null;
    doors?: number | null;
    luggage?: number | null;
    ac?: unknown;
  } | null;
  photo_urls?: unknown;
  photo_url?: unknown;
  photo_details?: unknown;
} | null): RentalCategoryFormInitialValues;
