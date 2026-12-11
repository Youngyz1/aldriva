import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Resend } from "resend";
import { BRAND } from "@/config/branding";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { getSiteUrl } from "@/lib/site-url";
import {
  buildConfirmationEmail,
  normalizeEmail,
  normalizeLanguage,
  type NewsletterLanguage,
} from "@/lib/newsletter-rules.mjs";

/**
 * lib/newsletter.ts
 *
 * Server-only newsletter plumbing: opaque token hashing, the signed form
 * token used to slow down bots, Resend contact sync, and the double opt-in
 * confirm/unsubscribe transitions. The subscribers table has no public
 * access, so every operation here goes through the service-role client.
 */

export const CONFIRMATION_TTL_MS = 48 * 60 * 60 * 1000;
export const CONFIRMATION_RESEND_COOLDOWN_MS = 60 * 1000;
const FORM_TOKEN_MIN_AGE_MS = 2500;
const FORM_TOKEN_MAX_AGE_MS = 2 * 60 * 60 * 1000;

export type SubscriberStatus = "pending" | "confirmed" | "unsubscribed";

export function createOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function formSecret(): string {
  const secret =
    process.env.NEWSLETTER_FORM_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Newsletter form secret is not configured.");
  return secret;
}

/**
 * Short-lived signed token embedded in the sign-up form. Bots can request one
 * too, but it must be at least 2.5 seconds old before the server accepts the
 * submission — combined with the honeypot and rate limits.
 */
export function issueFormToken(now = Date.now()): string {
  const issuedAt = String(now);
  const signature = createHmac("sha256", formSecret())
    .update(`newsletter-form:${issuedAt}`, "utf8")
    .digest("base64url");
  return `${issuedAt}.${signature}`;
}

export function verifyFormToken(token: string, now = Date.now()): boolean {
  if (typeof token !== "string" || token.length > 200) return false;
  const [issuedRaw, signature] = token.split(".");
  if (!issuedRaw || !signature || !/^\d{10,16}$/.test(issuedRaw)) return false;
  const issuedAt = Number(issuedRaw);
  const age = now - issuedAt;
  if (age < FORM_TOKEN_MIN_AGE_MS || age > FORM_TOKEN_MAX_AGE_MS) return false;
  try {
    const expected = createHmac("sha256", formSecret())
      .update(`newsletter-form:${issuedRaw}`, "utf8")
      .digest("base64url");
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function getNewsletterFromAddress(): string | null {
  const configured = process.env.RESEND_NEWSLETTER_FROM?.trim();
  if (configured) return configured;
  const fallback = process.env.RESEND_FROM_EMAIL?.trim();
  return fallback ? `${BRAND.name} <${fallback}>` : null;
}

function getResendClient(): Resend | null {
  const key = process.env.RESEND_API_KEY;
  return key ? new Resend(key) : null;
}

export type NewsletterIdentity = {
  businessName: string;
  postalAddress: string;
  configured: boolean;
};

/**
 * Business name and postal address come from platform settings. An address is
 * never invented: if either value is missing, sending is refused.
 */
export async function readNewsletterIdentity(): Promise<NewsletterIdentity> {
  const admin = createSupabaseAdmin();
  const { data } = await admin
    .from("platform_settings")
    .select("key, value")
    .in("key", ["newsletter_business_name", "newsletter_postal_address"]);

  const rows = (data ?? []) as Array<{ key: string; value: string | null }>;
  const businessName =
    rows.find((row) => row.key === "newsletter_business_name")?.value?.trim() ||
    BRAND.name;
  const postalAddress =
    rows.find((row) => row.key === "newsletter_postal_address")?.value?.trim() || "";

  return {
    businessName,
    postalAddress,
    configured: Boolean(businessName && postalAddress),
  };
}

function segmentIdFor(language: NewsletterLanguage): string | null {
  const value =
    language === "fr"
      ? process.env.RESEND_NEWSLETTER_SEGMENT_FR_ID
      : process.env.RESEND_NEWSLETTER_SEGMENT_EN_ID;
  return value?.trim() || null;
}

export function isResendSegmentConfigured(language: NewsletterLanguage): boolean {
  return Boolean(segmentIdFor(language));
}

/**
 * Add or update one contact in the language segment. Only confirmed
 * subscribers are ever passed here. Returns an error string on failure.
 */
export async function syncResendContact(input: {
  email: string;
  language: NewsletterLanguage;
  unsubscribed?: boolean;
}): Promise<string | null> {
  const resend = getResendClient();
  if (!resend) return "RESEND_API_KEY is not configured.";

  const email = normalizeEmail(input.email);
  const unsubscribed = input.unsubscribed === true;

  try {
    if (unsubscribed) {
      const { error } = await resend.contacts.update({ email, unsubscribed: true });
      // A missing contact is already unsubscribed from our point of view.
      if (error && !/not.?found|404/i.test(`${error.name} ${error.message}`)) {
        return `${error.name}: ${error.message}`;
      }
      return null;
    }

    const segmentId = segmentIdFor(input.language);
    if (!segmentId) {
      return `Resend newsletter segment for "${input.language}" is not configured.`;
    }

    const existing = await resend.contacts.get({ email });
    if (!existing.error) {
      const { error: updateError } = await resend.contacts.update({
        email,
        unsubscribed: false,
      });
      if (updateError) return `${updateError.name}: ${updateError.message}`;
      const { error: segmentError } = await resend.contacts.segments.add({
        email,
        segmentId,
      });
      // "already in segment" is success for our purposes.
      if (segmentError && !/already|exists/i.test(segmentError.message)) {
        return `${segmentError.name}: ${segmentError.message}`;
      }
      return null;
    }

    const { error } = await resend.contacts.create({
      email,
      unsubscribed: false,
      segments: [{ id: segmentId }],
    });
    return error ? `${error.name}: ${error.message}` : null;
  } catch (error) {
    return error instanceof Error ? error.message : "Resend request failed.";
  }
}

export async function markResendContactUnsubscribed(email: string): Promise<string | null> {
  return syncResendContact({ email, language: "en", unsubscribed: true });
}

/**
 * Best-effort sync of every confirmed subscriber of one language. Used right
 * before a broadcast so the segment matches the database, which stays the
 * source of truth. Never adds pending or unsubscribed rows.
 */
export async function syncConfirmedSubscribersToResend(
  language: NewsletterLanguage
): Promise<{ synced: number; failed: number; firstError: string | null }> {
  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("newsletter_subscribers")
    .select("email")
    .eq("status", "confirmed")
    .eq("language", language);

  if (error) {
    return { synced: 0, failed: 0, firstError: `Subscriber read failed: ${error.message}` };
  }

  const emails = ((data ?? []) as Array<{ email: string }>).map((row) => row.email);
  let synced = 0;
  let failed = 0;
  let firstError: string | null = null;
  const batchSize = 10;

  for (let index = 0; index < emails.length; index += batchSize) {
    const batch = emails.slice(index, index + batchSize);
    const results = await Promise.all(
      batch.map((email) => syncResendContact({ email, language }))
    );
    results.forEach((result) => {
      if (result) {
        failed += 1;
        if (!firstError) firstError = result;
      } else {
        synced += 1;
      }
    });
  }

  return { synced, failed, firstError };
}

async function deliverEmail(to: string, subject: string, html: string): Promise<string | null> {
  const resend = getResendClient();
  const from = getNewsletterFromAddress();
  if (!resend) return "RESEND_API_KEY is not configured.";
  if (!from) return "RESEND_NEWSLETTER_FROM is not configured.";
  try {
    const { error } = await resend.emails.send({ from, to, subject, html });
    return error ? `${error.name}: ${error.message}` : null;
  } catch (error) {
    return error instanceof Error ? error.message : "Send failed.";
  }
}

export type SubscribeInput = {
  email: string;
  language: NewsletterLanguage;
  source: "footer" | "articles";
};

/**
 * Create or refresh a pending subscription and send the confirmation email.
 * The caller always returns the same reply, so whether the address was
 * already registered is never disclosed.
 */
export async function requestConfirmation(input: SubscribeInput): Promise<void> {
  const email = normalizeEmail(input.email);
  const language = normalizeLanguage(input.language);
  const admin = createSupabaseAdmin();

  const { data: existingData } = await admin
    .from("newsletter_subscribers")
    .select("id, status, confirmation_sent_at")
    .eq("email", email)
    .maybeSingle();

  const existing = existingData as
    | { id: string; status: SubscriberStatus; confirmation_sent_at: string | null }
    | null;

  // Already confirmed: stay quiet, never re-send marketing to them.
  if (existing?.status === "confirmed") return;

  if (
    existing?.status === "pending" &&
    existing.confirmation_sent_at &&
    Date.now() - new Date(existing.confirmation_sent_at).getTime() <
      CONFIRMATION_RESEND_COOLDOWN_MS
  ) {
    return;
  }

  const identity = await readNewsletterIdentity();
  const from = getNewsletterFromAddress();
  if (!identity.configured || !from) {
    console.error(
      "[newsletter] confirmation not sent: newsletter business name/postal address or sender is not configured"
    );
    return;
  }

  const confirmToken = createOpaqueToken();
  const unsubscribeToken = createOpaqueToken();
  const nowIso = new Date().toISOString();
  const nextStatus: SubscriberStatus = "pending";

  const write = {
    email,
    language,
    status: nextStatus,
    source: input.source,
    consent_at: null,
    confirmation_token_hash: hashOpaqueToken(confirmToken),
    confirmation_sent_at: nowIso,
    unsubscribe_token_hash: hashOpaqueToken(unsubscribeToken),
  };

  if (existing) {
    const { error } = await admin
      .from("newsletter_subscribers")
      .update(write)
      .eq("id", existing.id);
    if (error) {
      console.error("[newsletter] pending update failed:", error.message);
      return;
    }
  } else {
    const { error } = await admin.from("newsletter_subscribers").insert(write);
    if (error) {
      // 23505 = unique violation: a concurrent request already created it.
      if (error.code !== "23505") {
        console.error("[newsletter] pending insert failed:", error.message);
        return;
      }
      return;
    }
  }

  const siteUrl = getSiteUrl();
  const emailContent = buildConfirmationEmail({
    language,
    confirmUrl: `${siteUrl}/newsletter/confirm?token=${encodeURIComponent(confirmToken)}`,
    unsubscribeUrl: `${siteUrl}/newsletter/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`,
    businessName: identity.businessName,
    postalAddress: identity.postalAddress,
  });
  if (!emailContent) return;

  const deliveryError = await deliverEmail(email, emailContent.subject, emailContent.html);
  if (deliveryError) {
    console.error("[newsletter] confirmation email failed:", deliveryError);
  }
}

export type ConfirmationResult =
  | { status: "confirmed"; language: NewsletterLanguage }
  | { status: "already"; language: NewsletterLanguage }
  | { status: "expired" }
  | { status: "invalid" };

export async function confirmSubscription(token: string): Promise<ConfirmationResult> {
  if (!token || token.length > 300) return { status: "invalid" };
  const admin = createSupabaseAdmin();
  const tokenHash = hashOpaqueToken(token);

  const { data } = await admin
    .from("newsletter_subscribers")
    .select("id, email, status, language, confirmation_sent_at")
    .eq("confirmation_token_hash", tokenHash)
    .maybeSingle();

  const row = data as
    | {
        id: string;
        email: string;
        status: SubscriberStatus;
        language: NewsletterLanguage;
        confirmation_sent_at: string | null;
      }
    | null;

  if (!row) return { status: "invalid" };
  const language = normalizeLanguage(row.language);
  if (row.status === "confirmed") return { status: "already", language };
  if (row.status === "unsubscribed") return { status: "invalid" };

  if (
    !row.confirmation_sent_at ||
    Date.now() - new Date(row.confirmation_sent_at).getTime() > CONFIRMATION_TTL_MS
  ) {
    return { status: "expired" };
  }

  const { error } = await admin
    .from("newsletter_subscribers")
    .update({
      status: "confirmed",
      consent_at: new Date().toISOString(),
      confirmation_token_hash: null,
    })
    .eq("id", row.id)
    .eq("status", "pending");

  if (error) {
    console.error("[newsletter] confirmation update failed:", error.message);
    return { status: "invalid" };
  }

  const syncError = await syncResendContact({ email: row.email, language });
  if (syncError) console.error("[newsletter] Resend contact sync failed:", syncError);

  return { status: "confirmed", language };
}

export type UnsubscribeResult =
  | { status: "unsubscribed"; language: NewsletterLanguage }
  | { status: "invalid" };

export async function unsubscribeByToken(token: string): Promise<UnsubscribeResult> {
  if (!token || token.length > 300) return { status: "invalid" };
  const admin = createSupabaseAdmin();
  const tokenHash = hashOpaqueToken(token);

  const { data } = await admin
    .from("newsletter_subscribers")
    .select("id, email, status, language")
    .eq("unsubscribe_token_hash", tokenHash)
    .maybeSingle();

  const row = data as
    | { id: string; email: string; status: SubscriberStatus; language: NewsletterLanguage }
    | null;
  if (!row) return { status: "invalid" };

  const language = normalizeLanguage(row.language);
  if (row.status !== "unsubscribed") {
    const { error } = await admin
      .from("newsletter_subscribers")
      .update({ status: "unsubscribed", confirmation_token_hash: null })
      .eq("id", row.id);
    if (error) {
      console.error("[newsletter] unsubscribe update failed:", error.message);
      return { status: "invalid" };
    }
  }

  await markResendContactUnsubscribed(row.email);
  return { status: "unsubscribed", language };
}

/** Webhook path: Resend says this contact is unsubscribed. */
export async function markSubscriberUnsubscribedByEmail(email: string): Promise<void> {
  const normalized = normalizeEmail(email);
  if (!normalized) return;
  const admin = createSupabaseAdmin();
  await admin
    .from("newsletter_subscribers")
    .update({ status: "unsubscribed", confirmation_token_hash: null })
    .eq("email", normalized)
    .neq("status", "unsubscribed");
}
