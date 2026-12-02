import { NextRequest, NextResponse } from "next/server";
import { clientIp } from "@/lib/rate-limit";
import { getSiteUrl } from "@/lib/site-url";
import { runVisitorAssistantTurn, type VisitorHistoryTurn } from "@/lib/visitor-assistant/engine";
import { isVisitorAssistantEnabled } from "@/lib/visitor-assistant/kill-switch";
import { checkVisitorIpRateLimits, consumeVisitorSessionTurn } from "@/lib/visitor-assistant/limits";
import {
  getValidatedVisitorSessionSecret,
  mintVisitorSessionCookie,
  signAssistantTurnProof,
  VISITOR_SESSION_COOKIE_NAME,
  verifyAssistantTurnProof,
  verifyVisitorSessionCookie,
} from "@/lib/visitor-assistant/session";
import { verifyTurnstileToken } from "@/lib/visitor-assistant/turnstile";
import type { VisitorLocale } from "@/lib/visitor-assistant/types";

const MAX_REQUEST_BYTES = 16384;
const MAX_MESSAGE_LENGTH = 500;
const MAX_HISTORY_ITEMS = 10;
const MAX_HISTORY_ITEM_LENGTH = 800;
const ALLOWED_BODY_FIELDS = new Set(["message", "locale", "history", "turnstileToken"]);

function jsonError(
  error: string,
  status: number,
  reason: string,
  extraHeaders?: Record<string, string>,
  code?: string
) {
  console.warn(`[visitor-assistant] route=chat status=${status} reason=${reason}`);
  return NextResponse.json(
    code ? { error, code } : { error },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...extraHeaders,
      },
    }
  );
}

function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  try {
    origins.add(new URL(getSiteUrl()).origin.toLowerCase());
  } catch {
    // Ignore invalid URL
  }
  for (const envHost of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
    if (envHost && typeof envHost === "string") {
      try {
        const normalized = envHost.startsWith("http") ? envHost : `https://${envHost}`;
        origins.add(new URL(normalized).origin.toLowerCase());
      } catch {
        // Ignore invalid URL
      }
    }
  }
  if (process.env.NODE_ENV !== "production") {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  return origins;
}

function isAllowedRequestOrigin(req: NextRequest): boolean {
  const allowed = getAllowedOrigins();
  if (allowed.size === 0) return false;

  const originHeader = req.headers.get("origin");
  if (originHeader) {
    return allowed.has(originHeader.trim().toLowerCase());
  }

  const refererHeader = req.headers.get("referer");
  if (refererHeader) {
    try {
      return allowed.has(new URL(refererHeader).origin.toLowerCase());
    } catch {
      return false;
    }
  }

  return false;
}

type RawHistoryTurn = {
  role: "user" | "assistant";
  content: string;
  proof?: string;
};

function parseBody(raw: unknown):
  | {
      ok: true;
      message: string;
      locale: VisitorLocale;
      history: RawHistoryTurn[];
      turnstileToken?: string;
    }
  | { ok: false } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false };
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_BODY_FIELDS.has(key)) {
      return { ok: false };
    }
  }

  const localeRaw = obj.locale ?? "en";
  if (localeRaw !== "en" && localeRaw !== "fr") {
    return { ok: false };
  }

  if (typeof obj.message !== "string") {
    return { ok: false };
  }
  const message = obj.message.trim();
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return { ok: false };
  }

  const history: RawHistoryTurn[] = [];
  if (obj.history !== undefined) {
    if (!Array.isArray(obj.history) || obj.history.length > MAX_HISTORY_ITEMS) {
      return { ok: false };
    }
    for (const item of obj.history) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        return { ok: false };
      }
      const turn = item as Record<string, unknown>;
      for (const turnKey of Object.keys(turn)) {
        if (turnKey !== "role" && turnKey !== "content" && turnKey !== "proof") {
          return { ok: false };
        }
      }
      if (
        (turn.role !== "user" && turn.role !== "assistant") ||
        typeof turn.content !== "string"
      ) {
        return { ok: false };
      }
      if (turn.proof !== undefined && (typeof turn.proof !== "string" || turn.proof.length > 128)) {
        return { ok: false };
      }
      const trimmedContent = turn.content.trim();
      if (!trimmedContent || trimmedContent.length > MAX_HISTORY_ITEM_LENGTH) {
        return { ok: false };
      }
      history.push({
        role: turn.role,
        content: trimmedContent,
        ...(typeof turn.proof === "string" ? { proof: turn.proof } : {}),
      });
    }
  }

  let turnstileToken: string | undefined;
  if (obj.turnstileToken !== undefined) {
    if (typeof obj.turnstileToken !== "string" || !obj.turnstileToken.trim()) {
      return { ok: false };
    }
    turnstileToken = obj.turnstileToken.trim();
  }

  return { ok: true, message, locale: localeRaw, history, turnstileToken };
}

export async function POST(req: NextRequest) {
  // 1. Kill switch FIRST (before session creation, Turnstile, or model calls)
  const enabled = await isVisitorAssistantEnabled();
  if (!enabled) {
    return jsonError("Service temporarily unavailable.", 503, "kill_switch_off");
  }

  // 2. Origin check
  if (!isAllowedRequestOrigin(req)) {
    return jsonError("Forbidden.", 403, "origin_denied");
  }

  // 3. Content-Type & request size checks
  const contentType = req.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    return jsonError("Invalid request.", 415, "invalid_content_type");
  }

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader);
    if (!Number.isFinite(parsedLength) || parsedLength > MAX_REQUEST_BYTES) {
      return jsonError("Request too large.", 413, "payload_too_large");
    }
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return jsonError("Invalid request.", 400, "invalid_body");
  }
  if (Buffer.byteLength(rawText, "utf8") > MAX_REQUEST_BYTES) {
    return jsonError("Request too large.", 413, "payload_too_large");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return jsonError("Invalid request.", 400, "invalid_body");
  }

  const body = parseBody(parsedJson);
  if (!body.ok) {
    return jsonError("Invalid request.", 400, "invalid_body");
  }

  // 4. Fail-closed per-IP rate limits (applies to every request including session creation)
  const ipLimit = await checkVisitorIpRateLimits(req);
  if (!ipLimit.allowed) {
    const status = ipLimit.reason === "unavailable" ? 503 : 429;
    const reason =
      ipLimit.reason === "missing_client_ip"
        ? "ip_unknown"
        : ipLimit.reason === "unavailable"
          ? "ip_limit_unavailable"
          : "ip_rate_limited";
    return jsonError(
      status === 503 ? "Service temporarily unavailable." : "Too many requests.",
      status,
      reason,
      ipLimit.retryAfter ? { "Retry-After": String(ipLimit.retryAfter) } : undefined
    );
  }

  // 5. Validate session secret strength before verifying or minting sessions
  const secretCheck = getValidatedVisitorSessionSecret();
  if (!secretCheck.ok) {
    return jsonError("Service temporarily unavailable.", 503, "session_secret_invalid");
  }

  // 6. Verify signed session cookie (signature + expiry BEFORE DB) or verify Turnstile
  const sessionCheck = verifyVisitorSessionCookie(req.headers.get("cookie"));
  let mintedCookie: ReturnType<typeof mintVisitorSessionCookie> = null;
  let remainingMessages: number | undefined;

  if (sessionCheck.valid) {
    const turn = await consumeVisitorSessionTurn(sessionCheck.sessionHash);
    if (!turn.allowed) {
      if (turn.reason === "unavailable" || turn.reason === "invalid_params") {
        return jsonError("Service temporarily unavailable.", 503, "session_rpc_failed");
      }
      return jsonError("Verification required.", 403, "session_turn_denied");
    }
    remainingMessages = turn.remaining;
  } else {
    if (!body.turnstileToken) {
      return jsonError("Verification required.", 403, "turnstile_missing_token");
    }
    const turnstile = await verifyTurnstileToken(body.turnstileToken, clientIp(req));
    if (!turnstile.ok) {
      const status = turnstile.reason === "missing_configuration" ? 503 : 403;
      const reason =
        turnstile.reason === "missing_configuration"
          ? "turnstile_not_configured"
          : "turnstile_failed";
      return jsonError(
        status === 503 ? "Service temporarily unavailable." : "Verification failed.",
        status,
        reason
      );
    }

    mintedCookie = mintVisitorSessionCookie();
    if (!mintedCookie) {
      return jsonError("Service temporarily unavailable.", 503, "session_secret_invalid");
    }

    const turn = await consumeVisitorSessionTurn(mintedCookie.sessionHash);
    if (!turn.allowed) {
      return jsonError("Service temporarily unavailable.", 503, "session_rpc_failed");
    }
    remainingMessages = turn.remaining;
  }

  const activeSessionId = sessionCheck.valid
    ? (sessionCheck.sessionId ?? "")
    : (mintedCookie?.sessionId ?? "");

  // Verify signed assistant turns against this sessionId; drop any unverified,
  // edited, out-of-order, or cross-session assistant turns.
  const verifiedHistory: VisitorHistoryTurn[] = [];
  let nextTurnIndex = 0;
  for (const turn of body.history) {
    if (turn.role === "user") {
      verifiedHistory.push({ role: "user", content: turn.content });
      continue;
    }
    if (
      activeSessionId &&
      typeof verifyAssistantTurnProof === "function" &&
      turn.proof
    ) {
      const check = verifyAssistantTurnProof({
        sessionId: activeSessionId,
        content: turn.content,
        proof: turn.proof,
        minTurnIndex: nextTurnIndex,
      });
      if (check.valid) {
        verifiedHistory.push({ role: "assistant", content: turn.content, verified: true });
        nextTurnIndex = check.turnIndex + 1;
      }
    }
  }

  // 7. Execute turn with isolated Gemini provider & strict tool/output guards
  const result = await runVisitorAssistantTurn({
    message: body.message,
    locale: body.locale,
    history: verifiedHistory,
  });

  if (!result.ok) {
    const status = result.code === "quota_exhausted" ? 429 : 503;
    const reason =
      result.diagnosticReason ??
      (result.code === "quota_exhausted"
        ? "daily_cap_reached"
        : result.code === "invalid_input"
          ? "invalid_body"
          : "model_error");
    return jsonError(
      result.error,
      status,
      reason,
      undefined,
      reason === "model_quota" ? "model_quota" : undefined
    );
  }

  const replyProof =
    activeSessionId && typeof signAssistantTurnProof === "function"
      ? signAssistantTurnProof({
          sessionId: activeSessionId,
          turnIndex: nextTurnIndex,
          text: result.reply,
        })
      : null;

  const res = NextResponse.json(
    {
      ok: true,
      reply: result.reply,
      ...(replyProof ? { proof: replyProof } : {}),
      ...(result.draftSummary ? { draftSummary: result.draftSummary } : {}),
      locale: result.locale,
      remainingMessages,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );

  if (mintedCookie) {
    res.cookies.set(
      VISITOR_SESSION_COOKIE_NAME,
      mintedCookie.cookieValue,
      mintedCookie.cookieOptions
    );
  }

  return res;
}
