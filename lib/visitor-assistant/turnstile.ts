import "server-only";
import { getSiteUrl } from "@/lib/site-url";

export const TURNSTILE_EXPECTED_ACTION = "visitor_assistant_chat";
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_LENGTH = 2048;

export interface TurnstileVerificationResult {
  ok: boolean;
  reason?:
    | "missing_configuration"
    | "missing_token"
    | "verification_failed"
    | "action_mismatch"
    | "hostname_mismatch"
    | "network_error";
}

export function getAllowedTurnstileHostnames(): Set<string> {
  const hostnames = new Set<string>();

  try {
    hostnames.add(new URL(getSiteUrl()).hostname.toLowerCase());
  } catch {
    // Ignore invalid site URL; remaining checks handle fail-closed
  }

  for (const envHost of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
    if (envHost && typeof envHost === "string") {
      try {
        const normalized = envHost.startsWith("http") ? envHost : `https://${envHost}`;
        hostnames.add(new URL(normalized).hostname.toLowerCase());
      } catch {
        // Ignore malformed preview URL
      }
    }
  }

  if (process.env.NODE_ENV !== "production") {
    hostnames.add("localhost");
    hostnames.add("127.0.0.1");
  }

  return hostnames;
}

/**
 * Verifies a Cloudflare Turnstile token server-side, enforcing:
 * - Both NEXT_PUBLIC_TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY configured
 * - Expected action === "visitor_assistant_chat"
 * - Hostname in allowed site hostnames
 * Fails closed on any missing config, error, or mismatch.
 */
export async function verifyTurnstileToken(
  token: unknown,
  remoteIp?: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<TurnstileVerificationResult> {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!siteKey || !secretKey) {
    return { ok: false, reason: "missing_configuration" };
  }

  if (typeof token !== "string" || !token.trim() || token.trim().length > MAX_TOKEN_LENGTH) {
    return { ok: false, reason: "missing_token" };
  }

  const allowedHostnames = getAllowedTurnstileHostnames();
  if (allowedHostnames.size === 0) {
    return { ok: false, reason: "missing_configuration" };
  }

  try {
    const form = new URLSearchParams();
    form.set("secret", secretKey);
    form.set("response", token.trim());
    if (remoteIp && remoteIp !== "unknown") {
      form.set("remoteip", remoteIp);
    }

    const res = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return { ok: false, reason: "network_error" };
    }

    const data = (await res.json()) as {
      success?: unknown;
      action?: unknown;
      hostname?: unknown;
    };

    if (data?.success !== true) {
      return { ok: false, reason: "verification_failed" };
    }

    if (data.action !== TURNSTILE_EXPECTED_ACTION) {
      return { ok: false, reason: "action_mismatch" };
    }

    if (
      typeof data.hostname !== "string" ||
      !allowedHostnames.has(data.hostname.toLowerCase())
    ) {
      return { ok: false, reason: "hostname_mismatch" };
    }

    return { ok: true };
  } catch {
    return { ok: false, reason: "network_error" };
  }
}
