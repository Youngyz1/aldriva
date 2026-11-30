/**
 * lib/ai/provider-error-diagnostics.ts
 *
 * Commit 15e: classifies a caught provider error into a coarse,
 * storable-without-leaking-anything category, so a stored message's
 * metadata can distinguish "out of credits" (402), "rate limited" (429),
 * a timeout, or anything else -- without ever persisting the raw error
 * text, which may echo back provider response bodies.
 *
 * Neither real provider (lib/ai/providers/openrouter.ts,
 * lib/ai/providers/gemini.ts) exposes a structured status code on the
 * Error it throws -- the status and cause are embedded only in
 * Error.message strings shaped like "... responded with status 402: ..."
 * and "... provider error: Request timed out after 15000ms". This
 * classifier depends on that exact wording in both provider files; if
 * either provider's error message text changes, matching silently falls
 * back to "other" (safe: never throws, just loses granularity) rather
 * than breaking.
 */

export type ProviderErrorCode = "http_402" | "http_429" | "http_5xx" | "timeout" | "other";

export interface ProviderErrorDiagnostics {
  code: ProviderErrorCode;
  httpStatus: number | null;
}

const HTTP_STATUS_RE = /responded with status (\d{3})/i;
const TIMEOUT_RE = /timed out after \d+ms/i;

export function classifyProviderError(err: unknown): ProviderErrorDiagnostics {
  const message = err instanceof Error ? err.message : String(err ?? "");

  const statusMatch = message.match(HTTP_STATUS_RE);
  if (statusMatch) {
    const status = parseInt(statusMatch[1], 10);
    if (status === 402) return { code: "http_402", httpStatus: status };
    if (status === 429) return { code: "http_429", httpStatus: status };
    if (status >= 500 && status <= 599) return { code: "http_5xx", httpStatus: status };
    return { code: "other", httpStatus: status };
  }

  if (TIMEOUT_RE.test(message)) {
    return { code: "timeout", httpStatus: null };
  }

  return { code: "other", httpStatus: null };
}
