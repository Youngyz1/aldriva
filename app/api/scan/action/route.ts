import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimitFailClosed } from "@/lib/rate-limit";
import { isScanActionsEnabled } from "@/lib/scan-actions/flag";
import { runScanAction } from "@/lib/scan-actions/run";

const SCAN_ACTIONS = ["pick_up", "deliver", "seat", "no_show", "refund"] as const;

const BodySchema = z.object({
  code: z.string().min(1).max(128),
  action: z.enum(SCAN_ACTIONS),
  clientScanId: z.string().max(64).optional().nullable(),
  clientScannedAt: z.string().datetime({ offset: true }).optional().nullable(),
  deviceId: z.string().max(64).optional().nullable(),
  cashCollected: z.boolean().optional().nullable(),
});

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
  if (!isScanActionsEnabled()) {
    return json({ error: "not_found" }, 404);
  }

  // Same-origin check unless a scanner Bearer token verifies
  const authHeader = request.headers.get("authorization");
  const hasBearer = authHeader && authHeader.startsWith("Bearer ");

  if (!hasBearer) {
    const origin = request.headers.get("origin");
    if (!origin || origin !== request.nextUrl.origin) {
      return json(INVALID_REQUEST, 400);
    }
  }

  // Rate limit by IP
  const isVercel = process.env.VERCEL === "1";
  const isLocalDevelopment = process.env.NODE_ENV === "development";
  const { trustedEventStaffClientIp } = await import("@/lib/staff/trusted-client-ip");
  const trustedIp = trustedEventStaffClientIp(request.headers, isVercel, isLocalDevelopment);
  if (!trustedIp) {
    return json(SERVICE_UNAVAILABLE, 503);
  }

  const ipHash = (await import("node:crypto")).createHash("sha256").update(trustedIp).digest("hex");
  const ipLimit = await checkRateLimitFailClosed("ipScanAction", `ip:${ipHash}`);
  if (!ipLimit.allowed) {
    return json(RATE_LIMITED, 429, ipLimit.retryAfter);
  }

  // Parse and validate body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(INVALID_REQUEST, 400);
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return json(INVALID_REQUEST, 400);
  }

  const { code, action, clientScanId, clientScannedAt, deviceId, cashCollected } = parsed.data;

  try {
    const admin = createSupabaseAdmin();
    const result = await runScanAction({
      admin,
      reqHeaders: request.headers,
      code,
      action,
      clientScanId,
      deviceId,
      cashCollected: cashCollected ?? false,
      clientScannedAt,
    });

    if (!result.ok) {
      // Business rejections return HTTP 200 so offline sync can read them
      switch (result.reason) {
        case "forbidden":
          return json({ error: "forbidden", reason: result.reason }, 403);
        case "not_found":
          return json({ error: "not_found", reason: result.reason }, 404);
        case "client_scan_id_reused":
          return json({ error: "conflict", reason: result.reason }, 409);
        default:
          // invalid_transition, payment_required, cash_confirmation_required,
          // courier_required, fulfilment_not_supported, too_early,
          // action_not_supported, status_changed
          return json({ outcome: "rejected", reason: result.reason }, 200);
      }
    }

    return json({
      ok: true,
      outcome: result.outcome,
      codeType: result.codeType,
      action: result.action,
      fromStatus: result.fromStatus,
      toStatus: result.toStatus,
      eventId: result.eventId,
      reason: result.reason ?? null,
    }, 200);
  } catch {
    return json(SERVICE_UNAVAILABLE, 503);
  }
}
