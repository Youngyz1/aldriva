export const BUSINESS_PROFILE_OFFERING_LIMIT: 12;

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

export function buildBusinessProfileOfferingAction(options: {
  type: "products" | "services" | "menu" | "rentals";
  item?: { id?: string | null; slug?: string | null; categoryId?: string | null; categorySlug?: string | null };
  locale?: string;
  website?: { slug: string; publishedPages: string[] } | null;
  contactActions?: readonly { kind?: string; href?: string | null }[];
  enquiryMessage?: string;
}):
  | { kind: "product" | "service" | "menu" | "rental" | "whatsapp" | "call"; href: string }
  | null;
