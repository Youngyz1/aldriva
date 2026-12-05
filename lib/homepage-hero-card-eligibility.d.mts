export type HeroCardKind = "media" | "event" | "fundraiser" | "business";

export type HeroCardEligibilityInput = {
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
  kind: HeroCardKind;
};

export type HeroCardLiveRecord = {
  status?: string | null;
  visibility?: string | null;
  deleted_at?: string | null;
  is_flagged?: boolean | null;
  event_date?: string | null;
} | null;

export function isHomepageHeroCardScheduled(
  card: Pick<HeroCardEligibilityInput, "is_active" | "starts_at" | "ends_at">,
  now?: Date
): boolean;

export function isHomepageHeroCardEligible(
  card: HeroCardEligibilityInput,
  liveRecord: HeroCardLiveRecord,
  now?: Date
): boolean;

export function checkAldrivaHeroPagePublicResult(
  check: () => Promise<boolean | null>
): Promise<boolean | null>;

export function shouldHideAldrivaHeroCard(publicResult: boolean | null): boolean;

export function isValidHomepageHeroUrl(value: unknown): boolean;
