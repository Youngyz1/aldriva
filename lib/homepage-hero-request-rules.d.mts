export type HomepageHeroRequestPayload = {
  link_url: string;
};

export type HomepageHeroRequestValidation =
  | { ok: true; value: HomepageHeroRequestPayload }
  | { ok: false; reason: "invalid_request" | "invalid_link" };

export function isHomepageHeroRequestImageKey(key: unknown, userId: unknown): boolean;

export function validateHomepageHeroRequestPayload(
  value: unknown,
  normalizeLink: (link: string) => string
): HomepageHeroRequestValidation;

export function canSubmitHomepageHeroRequest(input: {
  hasPending: boolean;
  rateLimit: { allowed?: boolean; unavailable?: boolean } | null | undefined;
}): { allowed: boolean; reason: "pending" | "rate_limit_unavailable" | "rate_limited" | null };

export function validateHomepageHeroRequesterMedia(
  value: unknown,
  limits?: { maxBytes?: number; allowedTypes?: readonly string[] },
):
  | { ok: true; value: { title_en: string; title_fr: string; image_type: string; image_size: number; image_base64: string } }
  | { ok: false; reason: "invalid_media" | "invalid_title" | "invalid_image" };

export function canCreateHomepageHeroRequest(input: { pendingCount: number; limit?: number }): {
  allowed: boolean;
  reason: "invalid_count" | "pending_limit" | null;
};

export function decideHomepageHeroRequest(input: {
  requestStatus: string;
  action: string;
  slot: number | null;
  openSlots: number[];
}):
  | { ok: true; status: "published" | "declined"; slot: number | null }
  | { ok: false; reason: "already_decided" | "invalid_action" | "no_open_slots" | "slot_unavailable" };

export function decideHomepageHeroManualRequest(input: {
  requestStatus: string;
  slot: number | null;
  openSlots: number[];
  hasPicture: boolean;
  titleEn: string;
}):
  | { ok: true; status: "published"; slot: number }
  | { ok: false; reason: "already_decided" | "no_open_slots" | "slot_unavailable" | "missing_picture" | "title_required" };
