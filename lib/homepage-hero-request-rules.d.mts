export type HomepageHeroRequestPayload = {
  link_url: string;
};

export type HomepageHeroRequestValidation =
  | { ok: true; value: HomepageHeroRequestPayload }
  | { ok: false; reason: "invalid_request" | "invalid_link" };

export function validateHomepageHeroRequestPayload(
  value: unknown,
  normalizeLink: (link: string) => string
): HomepageHeroRequestValidation;

export function canSubmitHomepageHeroRequest(input: {
  hasPending: boolean;
  rateLimit: { allowed?: boolean; unavailable?: boolean } | null | undefined;
}): { allowed: boolean; reason: "pending" | "rate_limit_unavailable" | "rate_limited" | null };

export function decideHomepageHeroRequest(input: {
  requestStatus: string;
  action: string;
  slot: number | null;
  openSlots: number[];
}):
  | { ok: true; status: "approved" | "declined"; slot: number | null }
  | { ok: false; reason: "already_decided" | "invalid_action" | "no_open_slots" | "slot_unavailable" };

export function decideHomepageHeroManualRequest(input: {
  requestStatus: string;
  slot: number | null;
  openSlots: number[];
  hasPicture: boolean;
  titleEn: string;
}):
  | { ok: true; status: "approved"; slot: number }
  | { ok: false; reason: "already_decided" | "no_open_slots" | "slot_unavailable" | "missing_picture" | "title_required" };
