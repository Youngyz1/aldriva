"use server";

import { headers } from "next/headers";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  hashOpaqueToken,
  issueFormToken,
  requestConfirmation,
  verifyFormToken,
} from "@/lib/newsletter";
import {
  isValidEmail,
  normalizeEmail,
  normalizeLanguage,
} from "@/lib/newsletter-rules.mjs";

export type NewsletterSubscribeInput = {
  email: string;
  language: string;
  source: "footer" | "articles";
  token: string;
  /** Explicit consent checkbox. Required server-side too. */
  consent: boolean;
  /** Honeypot. Real people never fill this. */
  company?: string;
};

export type NewsletterSubscribeResult = { ok: true };

/**
 * Signed token requested by the form on mount. A bot can request one too, but
 * the server only accepts submissions at least 2.5 seconds later.
 */
export async function getNewsletterFormToken(): Promise<{ token: string }> {
  return { token: issueFormToken() };
}

async function callerIp(): Promise<string> {
  const headerList = await headers();
  const realIp = headerList.get("x-real-ip");
  if (realIp) return realIp.trim();
  const forwarded = headerList.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

/**
 * Double opt-in request. Every path returns the same success shape, whether
 * the address is new, pending, confirmed, or already unsubscribed — the form
 * must never disclose list membership. It also never says "subscribed":
 * nothing is on the list until the confirmation link is used.
 */
export async function subscribeToNewsletter(
  input: NewsletterSubscribeInput
): Promise<NewsletterSubscribeResult> {
  try {
    if (input.company) return { ok: true };
    if (input.consent !== true) return { ok: true };
    if (!verifyFormToken(input.token)) return { ok: true };

    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) return { ok: true };

    const ipResult = await checkRateLimit("newsletterSubscribe", `ip:${await callerIp()}`);
    if (!ipResult.allowed) return { ok: true };

    const emailResult = await checkRateLimit(
      "newsletterSubscribeEmail",
      `email:${hashOpaqueToken(email)}`
    );
    if (!emailResult.allowed) return { ok: true };

    const source = input.source === "articles" ? "articles" : "footer";
    await requestConfirmation({
      email,
      language: normalizeLanguage(input.language),
      source,
    });
  } catch (error) {
    // Never leak internal failures to the visitor or reveal list state.
    console.error(
      "[newsletter] subscribe failed:",
      error instanceof Error ? error.message : error
    );
  }
  return { ok: true };
}
