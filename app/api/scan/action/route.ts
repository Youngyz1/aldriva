import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimitFailClosed } from "@/lib/rate-limit";
import { trustedEventStaffClientIp } from "@/lib/staff/trusted-client-ip";
import { isScanActionsEnabled } from "@/lib/scan-actions/flag";
import { validateBody } from "@/lib/scan-actions/validate-body";
import { runScanAction } from "@/lib/scan-actions/run";
import crypto from "node:crypto";

const INVALID_REQUEST = { error: "invalid_request" };
const RATE_LIMITED = { error: "rate_limited" };
const SERVICE_UNAVAILABLE = { error: "service_unavailable" };

function json(body: unknown, status: number, retryAfter?: number) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(retryAfter ? { "Retry-After": String(Math.max(1, retryAfter)) } : {}),
    },
  });
}

export async function POST(request: NextRequest) {
  const requestId = crypto.randomUUID();

  if (!isScanActionsEnabled()) {
    return json({ error: "not_found" }, 404);
  }

  // Any Authorization header at all -> 401 (session-only auth, tokens designed in Phase 4).
  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    return json({ error: "unauthorized" }, 401);
  }

  // Origin check is always required.
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin) {
    return json(INVALID_REQUEST, 400);
  }

  // Pre-auth IP rate limit.
  const isVercel = process.env.VERCEL === "1";
  const isLocalDevelopment = process.env.NODE_ENV === "development";
  const trustedIp = trustedEventStaffClientIp(request.headers, isVercel, isLocalDevelopment);
  if (!trustedIp) {
    return json(SERVICE_UNAVAILABLE, 503);
  }

  const ipHash = crypto.createHash("sha256").update(trustedIp).digest("hex");
  const ipLimit = await checkRateLimitFailClosed("ipScanAction", `ip:${ipHash}`);
  if (!ipLimit.allowed) {
    return json(RATE_LIMITED, 429, ipLimit.retryAfter);
  }

  // Parse and validate body (hand validation, no zod).
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(INVALID_REQUEST, 400);
  }

  const parsed = validateBody(body);
  if (!parsed) {
    return json(INVALID_REQUEST, 400);
  }

  const { code, action, clientScanId, clientScannedAt, deviceId, cashCollected } = parsed;

  try {
    const admin = createSupabaseAdmin();
    const result = await runScanAction({
      admin,
      code,
      action,
      clientScanId,
      deviceId,
      cashCollected,
      clientScannedAt,
      requestId,
    });

    if (result.kind === "failure") {
      switch (result.failure) {
        case "unauthorized":
          return json({ error: "unauthorized" }, 401);
        case "not_found":
          return json({ error: "not_found" }, 404);
        case "conflict":
          return json({ error: "conflict", reason: "client_scan_id_reused" }, 409);
        case "rate_limited":
          return json({ error: "rate_limited" }, 429, result.retryAfter);
        case "unavailable":
          return json(SERVICE_UNAVAILABLE, 503);
      }
    }

    // done -> HTTP 200 (including outcome rejected).
    return json({
      ok: true,
      outcome: result.outcome,
      codeType: result.codeType,
      action: result.action,
      fromStatus: result.fromStatus,
      toStatus: result.toStatus,
      eventId: result.eventId,
      reason: result.reason ?? null,
      paymentStatus: result.paymentStatus ?? null,
    }, 200);
  } catch {
    console.error(JSON.stringify({ event: "scan_action_unhandled", requestId }));
    return json(SERVICE_UNAVAILABLE, 503);
  }
}
