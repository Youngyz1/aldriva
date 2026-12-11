import { createHash } from "node:crypto";

/**
 * lib/newsletter-rules.mjs
 *
 * Pure, dependency-free rules for the platform newsletter: address
 * normalization, content hashing for send idempotency, and the HTML used by
 * confirmation and broadcast email. No I/O, no secrets, no database.
 */

export const NEWSLETTER_LANGUAGES = ["en", "fr"];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trim and lowercase an address. Returns "" for non-strings. */
export function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/** Basic, deliberately loose validation. The database repeats the shape check. */
export function isValidEmail(value) {
  const email = normalizeEmail(value);
  return email.length >= 3 && email.length <= 320 && EMAIL_PATTERN.test(email);
}

export function normalizeLanguage(value) {
  return value === "fr" ? "fr" : "en";
}

/**
 * Stable SHA-256 of a composed newsletter. Line endings and outer whitespace
 * are normalized so re-pasting the same copy resolves to the same hash and is
 * blocked as a duplicate.
 */
export function newsletterContentHash({ subjectEn, subjectFr, bodyEn, bodyFr }) {
  const part = (value) =>
    String(value ?? "")
      .replace(/\r\n?/g, "\n")
      .trim();
  const payload = [
    "subject:en",
    part(subjectEn),
    "subject:fr",
    part(subjectFr),
    "body:en",
    part(bodyEn),
    "body:fr",
    part(bodyFr),
  ].join("\n\u0000\n");
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

/**
 * Languages for which both a subject and a body are present. A newsletter can
 * be composed and sent in a single language; both languages are never required.
 */
export function newsletterCompleteLanguages({ subjectEn, subjectFr, bodyEn, bodyFr }) {
  const result = [];
  if (String(subjectEn ?? "").trim() && String(bodyEn ?? "").trim()) result.push("en");
  if (String(subjectFr ?? "").trim() && String(bodyFr ?? "").trim()) result.push("fr");
  return result;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Convert admin plain text into escaped paragraphs. */
export function textToParagraphHtml(text) {
  const trimmed = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!trimmed) return "";
  return trimmed
    .split(/\n{2,}/)
    .map((block) => `<p style="margin: 0 0 16px;">${escapeHtml(block).replace(/\n/g, "<br />")}</p>`)
    .join("");
}

/**
 * Postal footer. Returns null unless BOTH a business name and a real postal
 * address are configured — the app must never invent an address.
 */
export function buildEmailFooter({ businessName, postalAddress }) {
  const name = String(businessName ?? "").trim();
  const address = String(postalAddress ?? "").trim();
  if (!name || !address) return null;
  return `
    <div style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #e4e4e7; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
      <p style="margin: 0; font-size: 13px; line-height: 20px; color: #52525b;">
        <strong style="color: #18181b;">${escapeHtml(name)}</strong><br />
        ${escapeHtml(address).replace(/\n/g, "<br />")}
      </p>
    </div>`;
}

function emailShell({ title, bodyHtml, footerHtml, unsubscribeUrl, language }) {
  const isFr = language === "fr";
  const unsubscribe = unsubscribeUrl
    ? `<p style="margin: 12px 0 0; font-size: 12px; color: #71717a;">
         <a href="${escapeHtml(unsubscribeUrl)}" style="color: #71717a; text-decoration: underline;">
           ${isFr ? "Se désabonner" : "Unsubscribe"}
         </a>
       </p>`
    : "";
  return `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #18181b;">
    <h1 style="font-size: 22px; line-height: 30px; font-weight: 700; margin: 0 0 16px;">${escapeHtml(title)}</h1>
    <div style="font-size: 15px; line-height: 24px; color: #3f3f46;">${bodyHtml}</div>
    ${footerHtml ?? ""}
    ${unsubscribe}
  </div>`;
}

export function buildConfirmationEmail({
  language,
  confirmUrl,
  unsubscribeUrl,
  businessName,
  postalAddress,
}) {
  const lang = normalizeLanguage(language);
  const isFr = lang === "fr";
  const footerHtml = buildEmailFooter({ businessName, postalAddress });
  if (!footerHtml) return null;

  const subject = isFr
    ? "Confirmez votre inscription à l’infolettre Aldriva"
    : "Confirm your Aldriva newsletter subscription";
  const title = isFr ? "Confirmez votre adresse" : "Confirm your email address";
  const intro = isFr
    ? "Vous avez demandé à recevoir l’infolettre d’Aldriva. Aucune inscription n’est active tant que vous ne confirmez pas l’adresse ci-dessous."
    : "You asked to receive the Aldriva newsletter. Nothing is added to the list until you confirm the address below.";
  const note = isFr
    ? "Si vous n’êtes pas à l’origine de cette demande, ignorez simplement cet e-mail. Aucun message ne vous sera envoyé."
    : "If you did not request this, ignore this email. You will not be added to the list.";
  const button = isFr ? "Confirmer mon inscription" : "Confirm my subscription";

  const bodyHtml = `
    <p style="margin: 0 0 16px;">${escapeHtml(intro)}</p>
    <p style="margin: 0 0 24px;">
      <a href="${escapeHtml(confirmUrl)}" style="display: inline-block; background-color: #c2410c; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 22px; border-radius: 10px; font-size: 15px;">${escapeHtml(button)}</a>
    </p>
    <p style="margin: 0; font-size: 13px; color: #52525b;">${escapeHtml(note)}</p>`;

  return {
    subject,
    html: emailShell({
      title,
      bodyHtml,
      footerHtml,
      unsubscribeUrl,
      language: lang,
    }),
  };
}

export function buildBroadcastHtml({
  language,
  body,
  businessName,
  postalAddress,
  unsubscribeUrl,
}) {
  const lang = normalizeLanguage(language);
  const footerHtml = buildEmailFooter({ businessName, postalAddress });
  if (!footerHtml) return null;
  const bodyHtml = textToParagraphHtml(body);
  if (!bodyHtml) return null;
  return emailShell({
    title: lang === "fr" ? "L’infolettre Aldriva" : "The Aldriva newsletter",
    bodyHtml,
    footerHtml,
    unsubscribeUrl,
    language: lang,
  });
}

/** Values returned in the send log's recipient_counts / broadcast_ids. */
export function emptyLanguageRecord() {
  return { en: 0, fr: 0 };
}
