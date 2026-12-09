export const RENTAL_MAX_DURATION_DAYS: 30;
export const SEARCH_MAX_DAYS_AHEAD: 365;

export interface RentalSearchDateInput {
  start?: string | null;
  end?: string | null;
  timeZone?: string;
  now?: Date | string | number;
}

export type RentalSearchDateValidation =
  | { valid: true; hasDateFilter: boolean; start: string; end: string }
  | {
      valid: false;
      hasDateFilter: false;
      error: "malformed" | "endBeforeStart" | "timezoneInvalid" | "startInPast" | "rangeTooLong" | "tooFarAhead";
      start: string;
      end: string;
    };

export interface RentalSearchParams {
  city: string;
  start: string;
  end: string;
  category: string;
  make: string;
  transmission: "automatic" | "manual" | "";
  seats: 4 | 5 | 7 | null;
  q: string;
  page: 1 | 2;
}

export function validateRentalSearchDates(input?: RentalSearchDateInput): RentalSearchDateValidation;
export function normalizeRentalSearchText(value: unknown): string;
export function parseRentalSearchParams(params?: Record<string, string | string[] | undefined>): RentalSearchParams;
export function serializeRentalSearchParams(params?: Partial<RentalSearchParams>, page?: number): string;
