export type HomepageHeroManualValidation =
  | { ok: true; value: { link_url: string; title_en: string; title_fr: string } }
  | { ok: false; reason: "invalid_request" | "invalid_link" | "invalid_title" | "invalid_image" };

export function validateHomepageHeroManualPayload(
  value: unknown,
  normalizeLink: (link: string) => string | { kind: string; storedLink: string; fetchUrl: URL },
  limits: { maxBytes: number; allowedTypes: readonly string[] },
): HomepageHeroManualValidation;

export function shouldOfferHomepageHeroManualFallback(error: unknown): boolean;
export function homepageHeroManualErrorKey(error: unknown): "invalidLink" | "invalidTitle" | "invalidImage" | "publishFailed";
