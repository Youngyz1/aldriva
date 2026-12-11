export type NewsletterLanguage = "en" | "fr";

export const NEWSLETTER_LANGUAGES: readonly NewsletterLanguage[];

export function normalizeEmail(value: unknown): string;
export function isValidEmail(value: unknown): boolean;
export function normalizeLanguage(value: unknown): NewsletterLanguage;
export function newsletterContentHash(input: {
  subjectEn: unknown;
  subjectFr: unknown;
  bodyEn: unknown;
  bodyFr: unknown;
}): string;
export function newsletterCompleteLanguages(input: {
  subjectEn: unknown;
  subjectFr: unknown;
  bodyEn: unknown;
  bodyFr: unknown;
}): NewsletterLanguage[];
export function escapeHtml(value: unknown): string;
export function textToParagraphHtml(text: unknown): string;
export function buildEmailFooter(input: {
  businessName: unknown;
  postalAddress: unknown;
}): string | null;
export function buildConfirmationEmail(input: {
  language: unknown;
  confirmUrl: string;
  unsubscribeUrl: string;
  businessName: unknown;
  postalAddress: unknown;
}): { subject: string; html: string } | null;
export function buildBroadcastHtml(input: {
  language: unknown;
  body: unknown;
  businessName: unknown;
  postalAddress: unknown;
  unsubscribeUrl: string;
}): string | null;
export function emptyLanguageRecord(): { en: number; fr: number };
