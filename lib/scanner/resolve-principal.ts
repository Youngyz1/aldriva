import crypto from "node:crypto";

import { createSupabaseServer } from "@/lib/supabase-server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { hasEventOrOrganizerAccess } from "@/lib/event-auth";
import { verifyScannerToken } from "@/lib/offline-scanner-token";
import { isScannerTokenRevoked } from "@/lib/staff/scanner-revocations";
import { validateEventStaffSession } from "@/lib/staff/guest-session";
import type { ScannerPrincipal } from "@/lib/offline-scanner-token";

export type ResolveResult =
  | { ok: true; principal: ScannerPrincipal & { userId: string | null } }
  | { ok: false; status: number; code: string };

export async function resolveScannerPrincipal(
  req: Request,
  opts: { eventId: string; requires: { codeType: string; action: string } }
): Promise<ResolveResult> {
  const { eventId, requires } = opts;
  const admin = createSupabaseAdmin();
  let userId: string | null = null;
  let principal: (ScannerPrincipal & { userId: string | null }) | null = null;

  const authHeader = req.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.substring(7).trim();
    const { data: authData } = await admin.auth.getUser(token);
    if (authData?.user) {
      userId = authData.user.id;
      principal = {
        version: 1,
        userId,
        eventId,
        role: "signed_in",
        codeType: ["ticket"],
        actions: ["check_in"],
        scope: { event_id: eventId },
        iat: Date.now(),
        exp: Date.now() + 3600000,
      } as any;
    } else {
      const verified = verifyScannerToken(token, eventId);
      if (verified.valid && verified.principal) {
        const p = verified.principal;
        if (p.eventId !== eventId) {
          return { ok: false, status: 401, code: "event_mismatch" };
        }
        const revocation = await isScannerTokenRevoked(admin, p as any, crypto.randomUUID());
        if (revocation.revoked) {
          return { ok: false, status: 401, code: "scanner_token_revoked" };
        }
        principal = { ...p, userId: p.userId ?? null } as any;
        userId = p.userId ?? p.staffMemberId ?? null;
      }
    }
  }

  // cookie session
  if (!userId) {
    const supabase = await createSupabaseServer();
    const { data: serverAuth } = await supabase.auth.getUser();
    userId = serverAuth?.user?.id ?? null;
    if (userId) {
      principal = {
        version: 1,
        userId,
        eventId,
        role: "signed_in",
        codeType: ["ticket"],
        actions: ["check_in"],
        scope: { event_id: eventId },
        iat: Date.now(),
        exp: Date.now() + 3600000,
      } as any;
    }
  }

  // guest session cookie
  if (!userId) {
    const cookieHeader = req.headers.get("cookie") || "";
    const m = cookieHeader.match(new RegExp(`aldriva_event_staff_${eventId}=([^;]+)`));
    if (m) {
      const session = await validateEventStaffSession(eventId, m[1]);
      if (session) {
        userId = session.staffMemberId;
        principal = {
          version: 1,
          userId: null,
          staffMemberId: session.staffMemberId,
          eventId,
          role: session.role,
          entranceId: session.entranceId,
          codeType: ["ticket"],
          actions: ["check_in"],
          scope: { event_id: eventId },
          iat: Date.now(),
          exp: new Date(session.expiresAt).getTime(),
        } as any;
      }
    }
  }

  if (!principal || !userId) {
    return { ok: false, status: 401, code: "not_signed_in" };
  }

  // access check
  const canScan = await hasEventOrOrganizerAccess(userId, eventId, ["event_manager", "ticket_scanner"]);
  if (!canScan) {
    return { ok: false, status: 403, code: "no_permission" };
  }

  // capability check
  if (!principal.codeType.includes(requires.codeType as any) || !principal.actions.includes(requires.action as any)) {
    console.error("[scanner-capability]", { requestId: undefined, missing: requires });
    return { ok: false, status: 403, code: "scanner_capability_denied" };
  }

  return { ok: true, principal: { ...principal, userId } };
}
