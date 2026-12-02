import "server-only";
import crypto from "node:crypto";
import { VISITOR_SESSION_TTL_SECONDS } from "./limits";

export const VISITOR_SESSION_COOKIE_NAME = "aldriva_visitor_session";
const MIN_SECRET_LENGTH = 32;
const MIN_DISTINCT_CHARS = 12;
const WEAK_SECRET_FRAGMENTS = [
  "changeme",
  "placeholder",
  "secret",
  "password",
  "default",
  "123456",
  "visitor_session",
];

export interface VisitorSessionPayload {
  sid: string;
  exp: number; // unix ms
}

export type SessionSecretCheck =
  | { ok: true; secret: string }
  | { ok: false; reason: "missing_secret" | "weak_secret" };

/**
 * Validates VISITOR_SESSION_SECRET strength. Rejects missing, short (<32 chars),
 * low-entropy (<12 unique chars), or placeholder secrets.
 */
export function getValidatedVisitorSessionSecret(): SessionSecretCheck {
  const raw = process.env.VISITOR_SESSION_SECRET;
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, reason: "missing_secret" };
  }
  const secret = raw.trim();
  if (secret.length < MIN_SECRET_LENGTH) {
    return { ok: false, reason: "weak_secret" };
  }
  const lower = secret.toLowerCase();
  if (WEAK_SECRET_FRAGMENTS.some((frag) => lower.includes(frag))) {
    return { ok: false, reason: "weak_secret" };
  }
  const distinctChars = new Set(secret.split("")).size;
  if (distinctChars < MIN_DISTINCT_CHARS) {
    return { ok: false, reason: "weak_secret" };
  }
  return { ok: true, secret };
}

export function hashVisitorSessionId(sessionId: string): string {
  return crypto.createHash("sha256").update(sessionId).digest("hex");
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");
}

export function extractCookieValue(
  cookieHeader: string | null | undefined,
  cookieName: string
): string | null {
  if (!cookieHeader || typeof cookieHeader !== "string") return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === cookieName) {
      return part.slice(idx + 1).trim() || null;
    }
  }
  return null;
}

export type VerifySessionResult =
  | {
      valid: true;
      sessionId: string;
      sessionHash: string;
      expiresAtMs: number;
    }
  | {
      valid: false;
      reason: "missing" | "config_unavailable" | "malformed" | "bad_signature" | "expired";
    };

/**
 * Verifies the signed visitor session cookie signature AND expiry timestamp
 * BEFORE any database call to consume_visitor_session_turn.
 */
export function verifyVisitorSessionCookie(
  cookieHeader: string | null | undefined,
  nowMs: number = Date.now()
): VerifySessionResult {
  const secretCheck = getValidatedVisitorSessionSecret();
  if (!secretCheck.ok) {
    return { valid: false, reason: "config_unavailable" };
  }

  const rawCookie = extractCookieValue(cookieHeader, VISITOR_SESSION_COOKIE_NAME);
  if (!rawCookie) {
    return { valid: false, reason: "missing" };
  }

  const dotIdx = rawCookie.indexOf(".");
  if (dotIdx <= 0 || dotIdx === rawCookie.length - 1) {
    return { valid: false, reason: "malformed" };
  }

  const encodedPayload = rawCookie.slice(0, dotIdx);
  const providedSig = rawCookie.slice(dotIdx + 1);
  const expectedSig = signPayload(encodedPayload, secretCheck.secret);

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { valid: false, reason: "bad_signature" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    return { valid: false, reason: "malformed" };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { valid: false, reason: "malformed" };
  }

  const { sid, exp } = parsed as Partial<VisitorSessionPayload>;
  if (
    typeof sid !== "string" ||
    !/^[0-9a-f]{32}$/.test(sid) ||
    typeof exp !== "number" ||
    !Number.isFinite(exp)
  ) {
    return { valid: false, reason: "malformed" };
  }

  const maxAllowedExp = nowMs + VISITOR_SESSION_TTL_SECONDS * 1000 + 5000;
  if (exp <= nowMs || exp > maxAllowedExp) {
    return { valid: false, reason: "expired" };
  }

  return {
    valid: true,
    sessionId: sid,
    sessionHash: hashVisitorSessionId(sid),
    expiresAtMs: exp,
  };
}

export interface MintedVisitorSession {
  sessionId: string;
  sessionHash: string;
  cookieValue: string;
  expiresAtMs: number;
  cookieOptions: {
    httpOnly: true;
    secure: boolean;
    sameSite: "lax";
    path: "/";
    maxAge: number;
  };
}

/**
 * Mints a new signed HTTP-only visitor session (30-minute TTL).
 * Must ONLY be called after Turnstile verification succeeds.
 */
export function mintVisitorSessionCookie(
  nowMs: number = Date.now()
): MintedVisitorSession | null {
  const secretCheck = getValidatedVisitorSessionSecret();
  if (!secretCheck.ok) {
    return null;
  }

  const sessionId = crypto.randomBytes(16).toString("hex");
  const expiresAtMs = nowMs + VISITOR_SESSION_TTL_SECONDS * 1000;
  const encodedPayload = Buffer.from(
    JSON.stringify({ sid: sessionId, exp: expiresAtMs } satisfies VisitorSessionPayload),
    "utf8"
  ).toString("base64url");
  const sig = signPayload(encodedPayload, secretCheck.secret);

  return {
    sessionId,
    sessionHash: hashVisitorSessionId(sessionId),
    cookieValue: `${encodedPayload}.${sig}`,
    expiresAtMs,
    cookieOptions: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: VISITOR_SESSION_TTL_SECONDS,
    },
  };
}
