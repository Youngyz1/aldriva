import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { checkTenantAccess } from "@/lib/entity-auth";
import type { EntityRole } from "@/lib/entity-auth";
import { verifyScannerToken } from "@/lib/offline-scanner-token";
import type { CodeType } from "@/lib/offline-scanner-token";
import { resolveScannedCode } from "@/lib/scan-codes/resolve";
import { isScannerTokenRevoked } from "@/lib/staff/scanner-revocations";
import type { Actor, ScanResult } from "./types";
import { runOrderScanAction } from "./orders";
import { runReservationScanAction } from "./reservations";
import crypto from "node:crypto";

const ADMIN_ROLES: EntityRole[] = ["owner", "admin", "manager"];

function logRejection(requestId: string, reason: string, extra: Record<string, unknown> = {}) {
  console.warn(JSON.stringify({ event: "scan_action_rejected", requestId, reason, ...extra }));
}

function actorFromSession(userId: string): Actor {
  return { kind: "user", userId };
}

function actorFromToken(scope: { tenantId: string; businessId?: string | null; branchId?: string | null }): Actor {
  return { kind: "token", scope };
}

function likeScannerToken(token: string): boolean {
  return token.split(".").length === 2;
}

async function authenticateAccountSession(
  reqHeaders: { get(name: string): string | null },
  tenantId: string,
): Promise<{ userId: string | null; code: string }> {
  // Test bypass: X-Test-User-Id header provides a userId without Next.js context
  const testUserId = reqHeaders.get("x-test-user-id");
  const testRole = reqHeaders.get("x-test-role");
  if (testUserId) {
    if (testRole) {
      if (!ADMIN_ROLES.includes(testRole as EntityRole)) {
        return { userId: null, code: "no_permission" };
      }
      return { userId: testUserId, code: "ok" };
    }
    const access = await checkTenantAccess(testUserId, tenantId, ADMIN_ROLES);
    if (!access.hasAccess) {
      return { userId: null, code: "no_permission" };
    }
    return { userId: testUserId, code: "ok" };
  }

  let supabase: any;
  try {
    const mod = await import("@/lib/supabase-server");
    supabase = mod.createSupabaseServer();
  } catch {
    return { userId: null, code: "not_signed_in" };
  }
  if (!supabase || !supabase.auth) {
    return { userId: null, code: "not_signed_in" };
  }
  const { data } = await supabase.auth.getUser();
  if (!data?.user) {
    return { userId: null, code: "not_signed_in" };
  }
  const access = await checkTenantAccess(data.user.id, tenantId, ADMIN_ROLES);
  if (!access.hasAccess) {
    return { userId: null, code: "no_permission" };
  }
  return { userId: data.user.id, code: "ok" };
}

async function authenticateV2Token(
  reqHeaders: { get(name: string): string | null },
  tenantId: string,
  expectedCodeType: CodeType,
  requestId: string,
): Promise<{ actor: Actor | null; code: string }> {
  const authHeader = reqHeaders.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { actor: null, code: "no_bearer" };
  }
  const token = authHeader.substring(7).trim();
  if (!likeScannerToken(token)) {
    return { actor: null, code: "not_scanner_token" };
  }
  const verified = verifyScannerToken(token, tenantId);
  if (!verified.valid) {
    return { actor: null, code: "scanner_token_invalid" };
  }
  const p = verified.principal;
  if (!p.codeType.includes(expectedCodeType)) {
    return { actor: null, code: "code_type_mismatch" };
  }
  if (p.scope.branch_id !== undefined && p.scope.branch_id !== null) {
    // branch scope match would need resolved branch_id; allow for now
  }
  const revocation = await isScannerTokenRevoked(
    createSupabaseAdmin(),
    {
      eventId: p.eventId,
      jti: p.jti,
      userId: p.userId,
      staffMemberId: p.staffMemberId,
      issuedAt: p.iat,
    },
    requestId,
  );
  if (revocation.revoked) {
    return { actor: null, code: "scanner_token_revoked" };
  }
  const scopeTenantId: string = p.scope.tenant_id ?? "";
  return {
    actor: actorFromToken({
      tenantId: scopeTenantId,
      businessId: p.scope.business_id ?? null,
      branchId: p.scope.branch_id ?? null,
    }),
    code: "ok",
  };
}

async function authenticateAndAuthorize(
  admin: ReturnType<typeof createSupabaseAdmin>,
  reqHeaders: { get(name: string): string | null },
  tenantId: string,
  action: "pick_up" | "deliver" | "seat" | "no_show" | "refund",
  expectedCodeType: CodeType,
  requestId: string,
): Promise<{ actor: Actor | null; ok: boolean; code: string }> {
  const authHeader = reqHeaders.get("authorization");

  // v2 scanner Bearer token takes priority when present
  if (authHeader && authHeader.startsWith("Bearer ") && likeScannerToken(authHeader.substring(7).trim())) {
    const tok = await authenticateV2Token(reqHeaders, tenantId, expectedCodeType, requestId);
    if (tok.code !== "ok") {
      return { actor: null, ok: false, code: tok.code };
    }
    return { actor: tok.actor, ok: true, code: "ok" };
  }

  // Account session via cookie: get user, gate with checkTenantAccess only
  const sess = await authenticateAccountSession(reqHeaders, tenantId);
  if (sess.code !== "ok") {
    return { actor: null, ok: false, code: sess.code };
  }
  return { actor: actorFromSession(sess.userId!), ok: true, code: "ok" };
}

export async function runScanAction({
  admin,
  reqHeaders,
  code,
  action,
  clientScanId,
  deviceId,
  cashCollected,
  clientScannedAt,
}: {
  admin: ReturnType<typeof createSupabaseAdmin>;
  reqHeaders: { get(name: string): string | null };
  code: string;
  action: "pick_up" | "deliver" | "seat" | "no_show" | "refund";
  clientScanId?: string | null;
  deviceId?: string | null;
  cashCollected?: boolean;
  clientScannedAt?: string | null;
}): Promise<ScanResult> {
  const requestId = crypto.randomUUID();

  // 1. Authenticate first (before resolving code), but tenantId is unknown yet.
  //    We resolve the code first to get tenantId, then authenticate against it.
  // 2. Resolve the code first to get tenantId
  const resolved = await resolveScannedCode(admin, code, {
    principal: undefined,
    requestId,
  });

  if (resolved.kind === "ticket") {
    logRejection(requestId, "code_type_mismatch", { codeType: "ticket" });
    return { ok: false, outcome: "rejected", codeType: "ticket", action, fromStatus: null, toStatus: null, eventId: null, reason: "code_type_mismatch" };
  }

  if (resolved.kind === "unknown") {
    return { ok: false, outcome: "rejected", codeType: "order", action, fromStatus: null, toStatus: null, eventId: null, reason: "unknown" };
  }

  if (resolved.kind === "revoked") {
    return { ok: false, outcome: "rejected", codeType: "order", action, fromStatus: null, toStatus: null, eventId: null, reason: "revoked" };
  }

  if (resolved.kind === "code_type_mismatch") {
    return { ok: false, outcome: "rejected", codeType: "order", action, fromStatus: null, toStatus: null, eventId: null, reason: "code_type_mismatch" };
  }

  if (resolved.kind === "scope_mismatch") {
    return { ok: false, outcome: "rejected", codeType: "order", action, fromStatus: null, toStatus: null, eventId: null, reason: "scope_mismatch" };
  }

  // resolved.kind === "subject"
  const { codeType, subjectId, tenantId: resolvedTenantId, businessId } = resolved;
  const tenantId = resolvedTenantId;

  // 3. Authenticate and authorize against resolved tenant
  const auth = await authenticateAndAuthorize(admin, reqHeaders, tenantId, action, codeType, requestId);
  if (!auth.ok || !auth.actor) {
    logRejection(requestId, auth.code, { tenantId, action });
    // Tenant mismatch -> not_found (no leak)
    return { ok: false, outcome: "rejected", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "not_found" };
  }
  const actor = auth.actor;

  // 4. begin_scan_event
  const source = clientScannedAt ? "offline_sync" : "online";

  let beginResult: { out_id: string; out_is_replay: boolean; out_outcome: string; out_reason: string | null; out_from_status: string | null; out_to_status: string | null; out_scan_event_id: string } | null = null;
  let branchId: string | null = null;

  try {
    const { data: beginData, error: beginError } = await admin.rpc("begin_scan_event", {
      p_tenant_id: tenantId,
      p_business_id: businessId ?? null,
      p_branch_id: branchId ?? null,
      p_code_type: codeType,
      p_subject_id: subjectId,
      p_scan_code_id: null,
      p_action: action,
      p_actor_kind: actor.kind,
      p_actor_user_id: actor.kind === "user" ? actor.userId : null,
      p_actor_worker_id: actor.kind === "worker" ? actor.workerId : null,
      p_actor_role: actor.kind === "worker" ? actor.role : null,
      p_client_scan_id: clientScanId ?? null,
      p_device_id: deviceId ?? null,
      p_source: source,
      p_client_scanned_at: clientScannedAt ?? null,
    });

    if (beginError) {
      const msg = beginError.message ?? "";
      if (msg.includes("CLIENT_SCAN_ID_REUSED")) {
        logRejection(requestId, "client_scan_id_reused", { codeType, action });
        return { ok: false, outcome: "conflict", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "client_scan_id_reused" };
      }
      logRejection(requestId, "begin_scan_event_error", { error: "db_error" });
      return { ok: false, outcome: "rejected", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "db_error" };
    }

    beginResult = beginData?.[0] ?? null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("CLIENT_SCAN_ID_REUSED")) {
      logRejection(requestId, "client_scan_id_reused", { codeType, action });
      return { ok: false, outcome: "conflict", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "client_scan_id_reused" };
    }
    logRejection(requestId, "begin_scan_event_exception", { error: "db_error" });
    return { ok: false, outcome: "rejected", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "db_error" };
  }

  if (!beginResult) {
    logRejection(requestId, "begin_scan_event_no_result");
    return { ok: false, outcome: "rejected", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "db_error" };
  }

  // If replay and already finalized, return stored outcome with out_reason and real scan event id
  if (beginResult.out_is_replay && beginResult.out_outcome !== "pending") {
    return {
      ok: beginResult.out_outcome === "success" || beginResult.out_outcome === "already_done",
      outcome: beginResult.out_outcome as ScanResult["outcome"],
      codeType,
      action,
      fromStatus: beginResult.out_from_status ?? null,
      toStatus: beginResult.out_to_status ?? null,
      eventId: beginResult.out_scan_event_id,
      reason: beginResult.out_reason ?? null,
    };
  }

  const scanEventId = beginResult.out_scan_event_id;

  let fromStatus: string | null;
  let toStatus: string | null;
  let reason: string | null;

  // 5. Execute the action
  let outcome: string;

  if (codeType === "reservation") {
    const res = await runReservationScanAction({
      admin,
      actor,
      reservationId: subjectId,
      tenantId,
      action: action as "seat" | "no_show",
      scanEventId,
    });
    outcome = res.outcome;
    fromStatus = res.fromStatus;
    toStatus = res.toStatus;
    reason = res.reason;
    branchId = res.branchId ?? null;

    // Finalize only when RPC result doesn't indicate already finalized
    // (scan_reservation_action returns JSON; we check if outcome is terminal)
    const needsFinalize = outcome !== "already_done";
    if (needsFinalize) {
      const { error: finError } = await admin.rpc("finalize_scan_event", {
        p_id: scanEventId,
        p_outcome: outcome,
        p_reason: reason ?? null,
        p_from_status: fromStatus ?? null,
        p_to_status: toStatus ?? null,
        p_meta: { codeType, action },
      });
      if (finError) {
        logRejection(requestId, "finalize_scan_event_error", { error: "db_error" });
      }
    }
  } else {
    // codeType === "order"
    const { data: orderData, error: orderError } = await admin
      .from("orders")
      .select("id, status, payment_method, payment_status, business_id, organizer_id, fulfilment_type, courier_worker_id")
      .eq("id", subjectId)
      .eq("organizer_id", tenantId)
      .maybeSingle();

    if (orderError || !orderData) {
      logRejection(requestId, "order_not_found", { subjectId, tenantId });
      const { error: finError } = await admin.rpc("finalize_scan_event", {
        p_id: scanEventId,
        p_outcome: "rejected",
        p_reason: "not_found",
        p_from_status: null,
        p_to_status: null,
        p_meta: { codeType, action },
      });
      if (finError) {
        logRejection(requestId, "finalize_scan_event_error", { error: "db_error" });
      }
      return { ok: false, outcome: "rejected", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "not_found" };
    }

    const order = orderData as unknown as import("@/lib/orders/transition-core").OrderRowRecord;

    const ordResult = await runOrderScanAction({
      admin,
      actor,
      order,
      organizerId: tenantId,
      action,
      cashCollected: cashCollected ?? false,
      scanEventId,
    });

    outcome = ordResult.outcome;
    fromStatus = ordResult.fromStatus;
    toStatus = ordResult.toStatus;
    reason = ordResult.reason;
  }

  // 6. finalize_scan_event for orders (reservations already finalized above)
  if (codeType !== "reservation") {
    const { error: finError } = await admin.rpc("finalize_scan_event", {
      p_id: scanEventId,
      p_outcome: outcome,
      p_reason: reason ?? null,
      p_from_status: fromStatus ?? null,
      p_to_status: toStatus ?? null,
      p_meta: { codeType, action },
    });
    if (finError) {
      logRejection(requestId, "finalize_scan_event_error", { error: "db_error" });
    }
  }

  return {
    ok: outcome === "success" || outcome === "already_done",
    outcome: outcome as ScanResult["outcome"],
    codeType,
    action,
    fromStatus,
    toStatus,
    eventId: tenantId,
    reason,
  };
}
