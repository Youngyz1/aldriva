export type BusinessTagError = "invalid" | "too_many" | "too_long" | "empty" | "duplicate";

export type BusinessTagsValidation =
  | { valid: true; tags: string[] }
  | { valid: false; error: BusinessTagError };

export type BusinessProfileActionKind =
  | "call"
  | "whatsapp"
  | "email"
  | "website"
  | "directions"
  | "share";

export interface BusinessProfileAction {
  kind: BusinessProfileActionKind;
  href: string | null;
}

export function validateBusinessTags(value: unknown): BusinessTagsValidation;
export function parseBusinessTagsInput(value: unknown): BusinessTagsValidation;
export function buildBusinessProfileActions(business: {
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
} | null | undefined): BusinessProfileAction[];
export function getBusinessShareImage(heroImage: string | null | undefined, logo: string | null | undefined): string | null;
