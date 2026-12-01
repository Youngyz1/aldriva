import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimitFailClosed, clientIp } from "@/lib/rate-limit";

export const VISITOR_SESSION_TTL_SECONDS = 1800; // 30 minutes
export const VISITOR_SESSION_MAX_MESSAGES = 30;

function positiveIntegerEnv(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value || !/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function getVisitorGlobalDailyModelCap(): number {
  return positiveIntegerEnv("VISITOR_ASSISTANT_DAILY_MODEL_CAP", 200);
}

export interface VisitorIpRateLimitOutcome {
  allowed: boolean;
  reason?: "missing_client_ip" | "rate_limited" | "unavailable";
  retryAfter?: number;
}

/**
 * Enforces fail-closed per-IP burst (15/min default) and daily (100/day default)
 * limits. In production, blocks immediately if clientIp(request) === "unknown".
 */
export async function checkVisitorIpRateLimits(
  request: Request
): Promise<VisitorIpRateLimitOutcome> {
  const ip = clientIp(request);
  if (process.env.NODE_ENV === "production" && ip === "unknown") {
    return { allowed: false, reason: "missing_client_ip", retryAfter: 60 };
  }

  const identifier = `ip:${ip}`;
  const burst = await checkRateLimitFailClosed("visitorAssistantIpBurst", identifier);
  if (!burst.allowed) {
    return {
      allowed: false,
      reason: burst.unavailable ? "unavailable" : "rate_limited",
      retryAfter: burst.retryAfter,
    };
  }

  const daily = await checkRateLimitFailClosed("visitorAssistantIpDaily", identifier);
  if (!daily.allowed) {
    return {
      allowed: false,
      reason: daily.unavailable ? "unavailable" : "rate_limited",
      retryAfter: daily.retryAfter,
    };
  }

  return { allowed: true };
}

export interface VisitorCounterOutcome {
  allowed: boolean;
  reason?: string;
  count?: number;
  remaining?: number;
}

/**
 * Atomically consumes 1 turn from the server-tracked 30-min / 30-message
 * visitor session. Fails closed on any RPC error or malformed response.
 */
export async function consumeVisitorSessionTurn(
  sessionHash: string,
  maxMessages: number = VISITOR_SESSION_MAX_MESSAGES,
  ttlSeconds: number = VISITOR_SESSION_TTL_SECONDS
): Promise<VisitorCounterOutcome> {
  if (
    typeof sessionHash !== "string" ||
    sessionHash.trim().length < 32 ||
    !Number.isSafeInteger(maxMessages) ||
    maxMessages <= 0 ||
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds <= 0
  ) {
    return { allowed: false, reason: "invalid_params" };
  }

  try {
    const admin = createSupabaseAdmin();
    const { data, error } = await admin.rpc("consume_visitor_session_turn", {
      p_session_hash: sessionHash.trim(),
      p_max_messages: maxMessages,
      p_ttl_seconds: ttlSeconds,
    });

    if (error || !data || typeof data !== "object" || Array.isArray(data)) {
      return { allowed: false, reason: "unavailable" };
    }

    const row = data as {
      allowed?: unknown;
      reason?: unknown;
      count?: unknown;
      remaining?: unknown;
    };
    if (typeof row.allowed !== "boolean") {
      return { allowed: false, reason: "unavailable" };
    }

    return {
      allowed: row.allowed,
      reason: typeof row.reason === "string" ? row.reason : undefined,
      count: typeof row.count === "number" ? row.count : undefined,
      remaining: typeof row.remaining === "number" ? row.remaining : undefined,
    };
  } catch {
    return { allowed: false, reason: "unavailable" };
  }
}

/**
 * Atomically reserves 1 model call from the UTC daily global cap (200/day default).
 * Must be called BEFORE every model invocation (including retries/tool loops).
 * Fails closed on any RPC error or malformed response.
 */
export async function reserveVisitorModelCall(
  dailyCap: number = getVisitorGlobalDailyModelCap()
): Promise<VisitorCounterOutcome> {
  if (!Number.isSafeInteger(dailyCap) || dailyCap <= 0) {
    return { allowed: false, reason: "invalid_limit" };
  }

  try {
    const admin = createSupabaseAdmin();
    const { data, error } = await admin.rpc("reserve_visitor_model_call", {
      p_daily_cap: dailyCap,
    });

    if (error || !data || typeof data !== "object" || Array.isArray(data)) {
      return { allowed: false, reason: "unavailable" };
    }

    const row = data as {
      allowed?: unknown;
      reason?: unknown;
      count?: unknown;
      remaining?: unknown;
    };
    if (typeof row.allowed !== "boolean") {
      return { allowed: false, reason: "unavailable" };
    }

    return {
      allowed: row.allowed,
      reason: typeof row.reason === "string" ? row.reason : undefined,
      count: typeof row.count === "number" ? row.count : undefined,
      remaining: typeof row.remaining === "number" ? row.remaining : undefined,
    };
  } catch {
    return { allowed: false, reason: "unavailable" };
  }
}
