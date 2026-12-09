export const BUSINESS_PROFILE_OFFERING_LIMIT: 12;
export const BUSINESS_PROFILE_RENTAL_LIMIT: 48;

export function normalizeBusinessProfileCurrency(value: unknown): string | null;
export function getExplicitBusinessProfileCurrency(metadata: unknown): string | null;
export function resolveBusinessProfileOfferingPrice(
  type: "products" | "services" | "menu" | "rentals",
  amount: unknown,
  itemCurrency: unknown,
  siteCurrency: unknown,
):
  | { kind: "hidden" | "contact" }
  | { kind: "amount"; amount: number; currency: string; from: boolean };

export function buildBusinessProfileHref(locale: string | null | undefined, businessSlug: string): string;
export function buildBusinessRentalBookingHref(
  locale: string | null | undefined,
  businessSlug: string,
  vehicleId: string,
  dates?: { start?: string; end?: string },
): string;

export function buildBusinessProfileOfferingAction(options: {
  type: "products" | "services" | "menu" | "rentals";
  item?: { id?: string | null; slug?: string | null; categoryId?: string | null; categorySlug?: string | null };
  locale?: string;
  businessSlug?: string | null;
  website?: { slug: string; publishedPages: string[] } | null;
  contactActions?: readonly { kind?: string; href?: string | null }[];
  enquiryMessage?: string;
  rentalDates?: { start: string; end: string };
}):
  | { kind: "product" | "service" | "menu" | "rental" | "whatsapp" | "call"; href: string }
  | null;
