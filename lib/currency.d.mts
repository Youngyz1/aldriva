export type SupportedCurrency = "USD" | "NGN" | "GHS" | "XOF" | "XAF" | "KES";
export type CurrencyExponent = 0 | 2;

export const SUPPORTED_CURRENCIES: readonly SupportedCurrency[];
export const MIN_DONATION_MINOR: Readonly<Record<SupportedCurrency, bigint>>;
export const GOAL_PRESETS_MAJOR: Readonly<Record<SupportedCurrency, readonly number[]>>;

export function isSupportedCurrency(code: unknown): boolean;
export function normalizeCurrency(code: unknown): SupportedCurrency | null;
export function currencyExponent(code: unknown): CurrencyExponent | null;
export function getGoalPresets(code: unknown): number[];
export function parseMajorToMinor(value: unknown, code: unknown): bigint | null;
export function formatMinorToMajor(minor: unknown, code: unknown): string | null;
export function formatMinorCurrency(minor: unknown, code: unknown, locale?: string): string | null;
export function formatMajorCurrency(value: unknown, code: unknown, locale?: string): string | null;
export function formatExactCurrency(value: unknown, code: unknown, locale?: string): string | null;
export function sumMajorAmountsByCurrency(rows: readonly unknown[], amountKey?: string, currencyKey?: string): Record<string, string>;
export function aggregateMajorAmountsByCurrency(rows: readonly unknown[], amountKey?: string, currencyKey?: string): Record<string, { total: string; average: string; largest: string; count: number }>;
export function formatCurrencyTotals(totals: Readonly<Record<string, string>>, locale?: string): string;
export function getBachsPaymentMethodTypes(code: unknown): string[] | null;
