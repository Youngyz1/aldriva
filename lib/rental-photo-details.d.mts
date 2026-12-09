export interface RentalPhotoDetails {
  label?: string;
  description?: string;
  alt?: string;
}

export interface RentalVehicleLocationInput {
  locationLabel?: string | null;
  addressLine?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  latitude?: string | number | null;
  longitude?: string | number | null;
}

export const RENTAL_PHOTO_LIMITS: Readonly<{ label: 80; description: 500; alt: 300 }>;
export function pruneRentalPhotoDetails(value: unknown, photoUrls: readonly string[]): Record<string, RentalPhotoDetails>;
export function validateRentalPhotoDetails(value: unknown, photoUrls: readonly string[]):
  | { valid: true; details: Record<string, RentalPhotoDetails> }
  | { valid: false; error: string };
export function buildRentalItemPhotoFields(photoUrls: readonly string[], photoDetails: unknown): {
  photo_urls: string[];
  photo_url: string | null;
  photo_details: Record<string, RentalPhotoDetails>;
};
export function getInitialRentalVehiclePhotoUrls(vehicle?: {
  photo_urls?: unknown;
  photo_url?: unknown;
} | null): string[];
export function validateRentalVehicleLocation(value: unknown):
  | { valid: true; location: {
      location_label: string | null;
      address_line: string | null;
      city: string | null;
      region: string | null;
      country: string | null;
      latitude: number | null;
      longitude: number | null;
    } }
  | { valid: false; error: string };
