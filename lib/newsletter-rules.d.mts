export type NewsletterLanguage = "en" | "fr";
export type NewsletterLayout = "announcement" | "spotlight" | "letter";

export const NEWSLETTER_LANGUAGES: readonly NewsletterLanguage[];
export const NEWSLETTER_LAYOUTS: readonly NewsletterLayout[];

export function normalizeEmail(value: unknown): string;
export function isValidEmail(value: unknown): boolean;
export function normalizeLanguage(value: unknown): NewsletterLanguage;
export function newsletterContentHash(input: {
  layout: unknown;
  subjectEn: unknown;
  subjectFr: unknown;
  bodyEn: unknown;
  bodyFr: unknown;
  buttonTextEn: unknown;
  buttonTextFr: unknown;
  buttonUrlEn: unknown;
  buttonUrlFr: unknown;
  imageUrl: unknown;
  imageDescriptionEn: unknown;
  imageDescriptionFr: unknown;
  senderNameEn: unknown;
  senderNameFr: unknown;
}): string;
export function newsletterCompleteLanguages(input: {
  subjectEn: unknown;
  subjectFr: unknown;
  bodyEn: unknown;
  bodyFr: unknown;
}): NewsletterLanguage[];
export function escapeHtml(value: unknown): string;
export function textToParagraphHtml(text: unknown): string;
export function isHttpsUrl(value: unknown): boolean;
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
  layout?: unknown;
  subject?: unknown;
  body: unknown;
  buttonText?: unknown;
  buttonUrl?: unknown;
  imageUrl?: unknown;
  imageDescription?: unknown;
  senderName?: unknown;
  siteUrl?: unknown;
  businessName: unknown;
  postalAddress: unknown;
  unsubscribeUrl: string;
}): { subject: string; html: string } | null;
export function buildBroadcastText(input: {
  language: unknown;
  layout?: unknown;
  subject?: unknown;
  body: unknown;
  buttonText?: unknown;
  buttonUrl?: unknown;
  imageUrl?: unknown;
  imageDescription?: unknown;
  senderName?: unknown;
  siteUrl?: unknown;
  businessName: unknown;
  postalAddress: unknown;
  unsubscribeUrl: string;
}): { subject: string; text: string } | null;
export function emptyLanguageRecord(): { en: number; fr: number };
