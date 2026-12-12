import { createHash } from "node:crypto";

/**
 * lib/newsletter-rules.mjs
 *
 * Pure, dependency-free rules for the platform newsletter: address
 * normalization, content hashing for send idempotency, and the HTML used by
 * confirmation and broadcast email. No I/O, no secrets, no database.
 */

export const NEWSLETTER_LANGUAGES = ["en", "fr"];

/**
 * Supported newsletter layouts. The layout is part of the composed content so
 * it is included in the duplicate-send content hash.
 */
export const NEWSLETTER_LAYOUTS = ["announcement", "spotlight", "letter"];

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
export function newsletterContentHash({
  layout,
  subjectEn,
  subjectFr,
  bodyEn,
  bodyFr,
  buttonTextEn,
  buttonTextFr,
  buttonUrlEn,
  buttonUrlFr,
  imageUrl,
  imageDescriptionEn,
  imageDescriptionFr,
  senderNameEn,
  senderNameFr,
}) {
  const part = (value) =>
    String(value ?? "").replace(/\r\n?/g, "\n").trim();
  const payload = [
    "layout",
    part(layout),
    "subject:en",
    part(subjectEn),
    "subject:fr",
    part(subjectFr),
    "body:en",
    part(bodyEn),
    "body:fr",
    part(bodyFr),
    "buttonText:en",
    part(buttonTextEn),
    "buttonText:fr",
    part(buttonTextFr),
    "buttonUrl:en",
    part(buttonUrlEn),
    "buttonUrl:fr",
    part(buttonUrlFr),
    "imageUrl",
    part(imageUrl),
    "imageDescription:en",
    part(imageDescriptionEn),
    "imageDescription:fr",
    part(imageDescriptionFr),
    "senderName:en",
    part(senderNameEn),
    "senderName:fr",
    part(senderNameFr),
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

/** Matches only absolute https URLs. http:, mailto:, tel:, javascript: and relative URLs are rejected. */
const HTTPS_URL = /^https:\/\/\S+$/;

export function isHttpsUrl(value) {
  return typeof value === "string" && HTTPS_URL.test(value.trim());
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
  layout = "announcement",
  subject,
  body,
  buttonText,
  buttonUrl,
  imageUrl,
  imageDescription,
  senderName,
  siteUrl,
  businessName,
  postalAddress,
  unsubscribeUrl,
}) {
  const lang = normalizeLanguage(language);
  const isFr = lang === "fr";
  const footerHtml = buildEmailFooter({ businessName, postalAddress });
  if (!footerHtml) return null;

  const font =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  const baseUrl = siteUrl && isHttpsUrl(siteUrl) ? siteUrl.replace(/\/$/, "") : null;
  const logoUrl = baseUrl ? `${baseUrl}/logo-horizontal.png` : null;
  const title = escapeHtml(subject || (isFr ? "L’infolettre Aldriva" : "The Aldriva newsletter"));

  const styles = `
    table, td, h1, p, a, img { border: 0; margin: 0; padding: 0; font-family: ${font}; }
    body { width: 100% !important; margin: 0; padding: 0; background: #f4f4f5; color: #3f3f46; font-family: ${font}; font-size: 15px; line-height: 24px; }
    .container { width: 600px; max-width: 600px; background: #ffffff; }
    .wrapper { padding: 20px 0; }
    .cell { font-family: ${font}; }
    .headline { font-size: 24px; line-height: 32px; font-weight: 700; color: #18181b; margin: 0 0 16px; }
    .text p { margin: 0 0 16px; font-size: 15px; line-height: 24px; color: #3f3f46; }
    .image { margin: 0 0 16px; }
    .image img { width: 100%; height: auto; max-width: 600px; border-radius: 10px; display: block; }
    .caption { margin: 0 0 24px; font-size: 13px; line-height: 18px; color: #71717a; }
    .button { margin: 24px 0 0; }
    .button a { display: inline-block; background: #c2410c; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 15px; padding: 12px 22px; border-radius: 10px; border: 0; }
    .signoff { margin: 24px 0 0; font-size: 13px; line-height: 18px; color: #71717a; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; }
    .footer { border-top: 1px solid #e4e4e7; padding: 24px 32px; }
    .footer p { margin: 0 0 10px; font-size: 12px; line-height: 18px; color: #52525b; }
    .footer strong { color: #18181b; }
    .footer a { color: #71717a; text-decoration: underline; }
    @media only screen and (max-width: 600px) {
      .container { width: 100% !important; max-width: 100% !important; }
      .image img { width: 100% !important; }
      .button a { display: block !important; width: 100% !important; text-align: center; box-sizing: border-box; }
    }
    @media (prefers-color-scheme: dark) {
      .container { background: #09090b !important; }
      .headline { color: #ededed !important; }
      .text p { color: #fafafa !important; }
      .caption { color: #a1a1aa !important; }
      .signoff { color: #a1a1aa !important; }
      .footer { border-top-color: #27272a !important; }
      .footer p { color: #fafafa !important; }
      .footer strong { color: #ededed !important; }
      .footer a { color: #fb923c !important; }
    }
  `;

  const buttonHtml =
    buttonText && isHttpsUrl(buttonUrl)
      ? `<div class="button" style="margin: 24px 0 0;"><a href="${escapeHtml(
          buttonUrl
        )}" style="display: inline-block; background: #c2410c; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 15px; padding: 12px 22px; border-radius: 10px; font-family: ${font};">${escapeHtml(
          buttonText
        )}</a></div>`
      : "";

  const imageHtml =
    imageUrl && isHttpsUrl(imageUrl)
      ? `<div class="image" style="margin: 0 0 16px;"><img src="${escapeHtml(
          imageUrl
        )}" alt="${escapeHtml(
          imageDescription || subject || "Newsletter image"
        )}" style="width: 100%; height: auto; max-width: 600px; border-radius: 10px; display: block; font-family: ${font};" /></div>`
      : "";

  const senderHtml = senderName
    ? `<p class="signoff" style="margin: 24px 0 0; font-size: 13px; line-height: 18px; color: #71717a; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; font-family: ${font};">From ${escapeHtml(
        senderName
      )}</p>`
    : "";

  const bodyHtml = textToParagraphHtml(body);
  if (!bodyHtml && !imageHtml && !senderHtml) return null;

  const headerLogo = logoUrl
    ? `<a href="${escapeHtml(baseUrl)}" style="text-decoration: none;"><img src="${escapeHtml(
        logoUrl
      )}" alt="Aldriva" style="width: 160px; height: auto; display: block; border-radius: 10px; font-family: ${font};" /></a>`
    : `<div style="font-size: 20px; font-weight: 700; color: #18181b; font-family: ${font};">Aldriva</div>`;

  const headerRow = `<tr><td class="cell" style="padding: 24px 32px; border-bottom: 1px solid #e4e4e7; font-family: ${font};">${headerLogo}</td></tr>`;

  const headlineRow = `<tr><td class="cell" style="padding: 0 32px; font-family: ${font};"><h1 class="headline" style="font-size: 24px; line-height: 32px; font-weight: 700; color: #18181b; margin: 0 0 16px; font-family: ${font};">${title}</h1></td></tr>`;

  const bodyRow = bodyHtml ? `<tr><td class="cell text" style="padding: 0 32px; font-family: ${font}; font-size: 15px; line-height: 24px; color: #3f3f46;">${bodyHtml}</td></tr>` : "";

  const imageRow = imageHtml ? `<tr><td class="cell" style="padding: 0 32px; font-family: ${font};">${imageHtml}</td></tr>` : "";

  const buttonRow =
    layout !== "letter" && buttonHtml ? `<tr><td class="cell" style="padding: 0 32px; font-family: ${font};">${buttonHtml}</td></tr>` : "";

  const signoffRow =
    layout === "letter" || senderHtml ? `<tr><td class="cell" style="padding: 0 32px; font-family: ${font};">${senderHtml}</td></tr>` : "";

  const unsubscribeHtml = unsubscribeUrl
    ? `<p style="margin: 12px 0 0; font-size: 12px; line-height: 18px; color: #71717a; font-family: ${font};"><a href="${escapeHtml(
        unsubscribeUrl
      )}" style="color: #71717a; text-decoration: underline; font-weight: 600; font-family: ${font};">${isFr ? "Se désabonner" : "Unsubscribe"}</a></p>`
    : "";
  const footerRow = `<tr><td class="cell footer" style="border-top: 1px solid #e4e4e7; padding: 24px 32px; font-family: ${font};">${footerHtml}${unsubscribeHtml}</td></tr>`;

  const content = [headerRow];
  if (layout === "spotlight" && imageHtml) content.push(imageRow);
  content.push(headlineRow);
  if (bodyHtml) content.push(bodyRow);
  if (layout !== "letter" && buttonHtml) content.push(buttonRow);
  if (senderHtml) content.push(signoffRow);
  content.push(footerRow);

  return {
    subject: subject || (isFr ? "L’infolettre Aldriva" : "The Aldriva newsletter"),
    html: `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title}</title>
${styles}
</head>
<body style="margin: 0; padding: 0; width: 100%; background: #f4f4f5; color: #3f3f46; font-family: ${font}; font-size: 15px; line-height: 24px;">
  <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
    <tr>
      <td align="center" style="padding: 20px 0; font-family: ${font};">
        <table role="presentation" class="container" cellspacing="0" cellpadding="0" border="0" align="center" width="600" style="max-width: 600px; width: 600px; background: #ffffff; font-family: ${font};">
          ${content}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`,
  };
}

export function buildBroadcastText({
  language,
  layout = "announcement",
  subject,
  body,
  buttonText,
  buttonUrl,
  imageUrl,
  imageDescription,
  senderName,
  businessName,
  postalAddress,
  unsubscribeUrl,
}) {
  const lang = normalizeLanguage(language);
  const isFr = lang === "fr";
  const name = String(businessName ?? "").trim();
  const address = String(postalAddress ?? "").trim();
  if (!name || !address) return null;

  const title = subject || (isFr ? "L’infolettre Aldriva" : "The Aldriva newsletter");
  const lines = [title, ""];

  const blocks = String(body ?? "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .filter((block) => block.trim());
  for (const block of blocks) {
    lines.push(block.trim());
    lines.push("");
  }

  const isButtonLayout = layout === "announcement" || layout === "spotlight";

  if (layout === "spotlight" && imageUrl && isHttpsUrl(imageUrl)) {
    lines.push(subject || "Newsletter image");
    lines.push(imageUrl);
    if (imageDescription) lines.push(imageDescription);
    lines.push("");
  }

  if (isButtonLayout && buttonText && isHttpsUrl(buttonUrl)) {
    lines.push(`${buttonText}: ${buttonUrl}`);
    lines.push("");
  }
  if (senderName) {
    lines.push(`From ${senderName}`);
    lines.push("");
  }

  lines.push(name);
  lines.push(address);
  lines.push("");
  lines.push(`${isFr ? "Se désabonner" : "Unsubscribe"}: ${unsubscribeUrl || ""}`);

  return {
    subject: title,
    text: lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n",
  };
}

/** Values returned in the send log's recipient_counts / broadcast_ids. */
export function emptyLanguageRecord() {
  return { en: 0, fr: 0 };
}
