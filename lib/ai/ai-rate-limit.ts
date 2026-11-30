/**
 * lib/ai/ai-rate-limit.ts
 *
 * Fail-closed, DB-backed rate limiting for the Organizer AI Assistant's chat
 * and confirm flows (commit 14a). Deliberately separate from
 * lib/rate-limit.ts's existing checkRateLimit/enforceRateLimit, which fails
 * OPEN by design for payment-adjacent endpoints — that contract must never be
 * reused here. Calls a new RPC, check_ai_dual_rate_limit (migration 274,
 * written but not applied), which shares the existing rate_limits table
 * (migration_54) but enforces two independent buckets (user-scoped,
 * organizer-scoped) atomically, both-or-neither.
 */

import { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { MessageKey } from "@/lib/ai/messages";

/** Limits defined once; nothing else may hardcode these numbers. */
export const AI_RATE_LIMITS = {
  chat: {
    user: { limit: 20, windowSeconds: 60 },
    org: { limit: 200, windowSeconds: 86400 },
  },
  confirm: {
    user: { limit: 10, windowSeconds: 60 },
    org: { limit: 100, windowSeconds: 86400 },
  },
} as const;

export type RateLimitOutcome = "allowed" | "limited" | "unavailable";

/**
 * Canonicalizes a user/organizer id before it becomes part of a bucket key.
 * Postgres compares `uuid` columns (getEntityRole's own .eq() calls, for
 * example) case-insensitively and brace/hyphen-agnostically, so two different
 * TEXT spellings of the SAME id (uppercase vs lowercase, braced vs bare,
 * hyphenated vs not) already resolve to the same row everywhere else in this
 * codebase -- without this normalization, rate_limits.bucket_key is a plain
 * TEXT column with exact equality, so a caller could silently get extra
 * quota just by varying how it spells its own id across requests.
 *
 * Rule: lowercase, strip braces/hyphens; if the result is a clean 32-hex-char
 * string, use it (this is the canonical form for any UUID spelling); any
 * other shape (a non-UUID test id, for instance) falls back to the
 * LOWERCASED ORIGINAL -- not the stripped form -- so a non-UUID id's own
 * hyphens are preserved, only its case is normalized.
 */
export function canonicalizeId(id: string): string {
  const lower = id.toLowerCase();
  const stripped = lower.replace(/[{}-]/g, "");
  return /^[0-9a-f]{32}$/.test(stripped) ? stripped : lower;
}

interface DualRateLimitParams {
  userBucketKey: string;
  userLimit: number;
  userWindowSeconds: number;
  orgBucketKey: string;
  orgLimit: number;
  orgWindowSeconds: number;
}

/**
 * Calls check_ai_dual_rate_limit exactly once. Three possible outcomes:
 *   "allowed"     -- data.allowed is exactly true.
 *   "limited"     -- data.allowed is exactly false (a real, counted denial).
 *   "unavailable" -- any thrown error, any Supabase `error` result, or any
 *                    response whose shape is not a plain object with a
 *                    boolean `allowed` field. Never treated as "allowed".
 * Logged failures never include the caller's message content or any secret
 * value — only the fact of the failure and, where present, a DB error code.
 */
export async function checkAiDualRateLimit(params: DualRateLimitParams): Promise<RateLimitOutcome> {
  try {
    const admin = createSupabaseAdmin();
    const { data, error } = await admin.rpc("check_ai_dual_rate_limit", {
      p_user_bucket_key: params.userBucketKey,
      p_user_limit: params.userLimit,
      p_user_window_seconds: params.userWindowSeconds,
      p_org_bucket_key: params.orgBucketKey,
      p_org_limit: params.orgLimit,
      p_org_window_seconds: params.orgWindowSeconds,
    });

    if (error) {
      console.error("[ai-rate-limit] check_ai_dual_rate_limit unavailable, code:", error.code ?? "unknown");
      return "unavailable";
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      console.error("[ai-rate-limit] check_ai_dual_rate_limit unavailable: malformed response shape");
      return "unavailable";
    }
    const allowed = (data as { allowed?: unknown }).allowed;
    if (allowed === true) return "allowed";
    if (allowed === false) return "limited";
    console.error("[ai-rate-limit] check_ai_dual_rate_limit unavailable: allowed field not boolean");
    return "unavailable";
  } catch {
    console.error("[ai-rate-limit] check_ai_dual_rate_limit threw");
    return "unavailable";
  }
}

export async function checkChatRateLimit(userId: string, organizerId: string): Promise<RateLimitOutcome> {
  return checkAiDualRateLimit({
    userBucketKey: `chat_user:${canonicalizeId(userId)}`,
    userLimit: AI_RATE_LIMITS.chat.user.limit,
    userWindowSeconds: AI_RATE_LIMITS.chat.user.windowSeconds,
    orgBucketKey: `chat_org:${canonicalizeId(organizerId)}`,
    orgLimit: AI_RATE_LIMITS.chat.org.limit,
    orgWindowSeconds: AI_RATE_LIMITS.chat.org.windowSeconds,
  });
}

export async function checkConfirmRateLimit(userId: string, organizerId: string): Promise<RateLimitOutcome> {
  return checkAiDualRateLimit({
    userBucketKey: `confirm_user:${canonicalizeId(userId)}`,
    userLimit: AI_RATE_LIMITS.confirm.user.limit,
    userWindowSeconds: AI_RATE_LIMITS.confirm.user.windowSeconds,
    orgBucketKey: `confirm_org:${canonicalizeId(organizerId)}`,
    orgLimit: AI_RATE_LIMITS.confirm.org.limit,
    orgWindowSeconds: AI_RATE_LIMITS.confirm.org.windowSeconds,
  });
}

/** "allowed" needs no message. "limited"/"unavailable" map to their catalog key. */
export function rateLimitMessageKey(outcome: RateLimitOutcome): MessageKey | null {
  if (outcome === "limited") return "ai_rate_limited";
  if (outcome === "unavailable") return "ai_disabled";
  return null;
}
