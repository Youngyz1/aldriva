import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { checkTenantAccess } from "@/lib/entity-auth";
import type { EntityRole } from "@/lib/entity-auth";
import type { ResolvedScannerPrincipal } from "@/lib/scanner/resolve-principal";
import { resolveScannerPrincipal } from "@/lib/scanner/resolve-principal";
import type { ScannerRequestLike } from "@/lib/scanner/resolve-principal";
import { resolveScannedCode } from "@/lib/scan-codes/resolve";
import { isScanActionsEnabled } from "@/lib/scan-actions/flag";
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

async function authenticateAndAuthorize(
  admin: ReturnType<typeof createSupabaseAdmin>,
  reqHeaders: { get(name: string): string | null },
  tenantId: string,
  action: "pick_up" | "deliver" | "seat" | "no_show",
  requestId: string,
): Promise<{ actor: Actor | null; ok: boolean; code: string }> {
  const authHeader = reqHeaders.get("authorization");

  // Try v2 scanner Bearer token first
  if (authHeader && authHeader.startsWith("Bearer ") && likeScannerToken(authHeader.substring(7).trim())) {
    const token = authHeader.substring(7).trim();
    const { verifyScannerToken } = await import("@/lib/offline-scanner-token");
    const verified = verifyScannerToken(token);
    if (verified.valid && verified.principal.scope && verified.principal.scope.tenant_id === tenantId) {
      const p = verified.principal;
      const scopeTenantId = p.scope.tenant_id as string;
      if (p.actions.includes(action)) {
        return { actor: actorFromToken({ tenantId: scopeTenantId, businessId: p.scope.business_id ?? null, branchId: p.scope.branch_id ?? null }), ok: true, code: "ok" };
      }
      return { actor: null, ok: false, code: "scanner_capability_denied" };
    }
    return { actor: null, ok: false, code: "scanner_token_invalid" };
  }

  // Use the existing resolver for account sessions / cookie / guest
  const resolver: ScannerRequestLike = { headers: reqHeaders };
  const resolved = await resolveScannerPrincipal(resolver, {
    eventId: tenantId,
    requires: { codeType: "order" as const, action },
    requestId,
    recheckMembership: true,
    entityRoles: ADMIN_ROLES,
  });

  if (!resolved.ok) {
    return { actor: null, ok: false, code: resolved.code };
  }

  const p = resolved.principal;
  if (!p.userId) {
    return { actor: null, ok: false, code: "no_permission" };
  }

  // Tenant-scoped access check for the code's tenant
  const access = await checkTenantAccess(p.userId, tenantId, ADMIN_ROLES);
  if (!access.hasAccess) {
    return { actor: null, ok: false, code: "no_permission" };
  }

  return { actor: actorFromSession(p.userId), ok: true, code: "ok" };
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
  action: "pick_up" | "deliver" | "seat" | "no_show";
  clientScanId?: string | null;
  deviceId?: string | null;
  cashCollected?: boolean;
  clientScannedAt?: string | null;
}): Promise<ScanResult> {
  const requestId = crypto.randomUUID();

  // 1. Resolve the code first to get tenantId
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
  const { codeType, subjectId, tenantId: resolvedTenantId, businessId, branchId } = resolved;
  const tenantId = resolvedTenantId;

  // 2. Authenticate and authorize against resolved tenant
  const auth = await authenticateAndAuthorize(admin, reqHeaders, tenantId, action, requestId);
  if (!auth.ok || !auth.actor) {
    logRejection(requestId, auth.code, { tenantId, action });
    return { ok: false, outcome: "rejected", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: auth.code };
  }
  const actor = auth.actor;

  // 3. begin_scan_event
  const source = clientScannedAt ? "offline_sync" : "online";

  let beginResult: { out_id: string; out_is_replay: boolean; out_outcome: string; out_from_status: string | null; out_to_status: string | null; out_scan_event_id: string } | null = null;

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
      logRejection(requestId, "begin_scan_event_error", { error: msg });
      return { ok: false, outcome: "rejected", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: msg || "db_error" };
    }

    beginResult = beginData?.[0] ?? null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("CLIENT_SCAN_ID_REUSED")) {
      logRejection(requestId, "client_scan_id_reused", { codeType, action });
      return { ok: false, outcome: "conflict", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "client_scan_id_reused" };
    }
    logRejection(requestId, "begin_scan_event_exception", { error: msg });
    return { ok: false, outcome: "rejected", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "db_error" };
  }

  if (!beginResult) {
    logRejection(requestId, "begin_scan_event_no_result");
    return { ok: false, outcome: "rejected", codeType, action, fromStatus: null, toStatus: null, eventId: tenantId, reason: "db_error" };
  }

  // If replay and already finalized, return stored outcome
  if (beginResult.out_is_replay && beginResult.out_outcome !== "pending") {
    return {
      ok: beginResult.out_outcome === "success" || beginResult.out_outcome === "already_done",
      outcome: beginResult.out_outcome as ScanResult["outcome"],
      codeType,
      action,
      fromStatus: beginResult.out_from_status ?? null,
      toStatus: beginResult.out_to_status ?? null,
      eventId: tenantId,
      reason: null,
    };
  }

  const scanEventId = beginResult.out_scan_event_id;

  // 4. Execute the action
  let outcome: string;
  let fromStatus: string | null;
  let toStatus: string | null;
  let reason: string | null;
  let paymentStatus: string | null;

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
    paymentStatus = res.paymentStatus ?? null;

    try {
      await admin.rpc("finalize_scan_event", {
        p_id: scanEventId,
        p_outcome: outcome,
        p_reason: reason ?? null,
        p_from_status: fromStatus ?? null,
        p_to_status: toStatus ?? null,
        p_meta: JSON.stringify({ codeType, action }),
      });
    } catch {
      // Non-fatal
    }
  } else {
    // codeType === "order"
    const { data: orderData, error: orderError } = await admin
      .from("orders")
      .select("*")
      .eq("id", subjectId)
      .eq("organizer_id", tenantId)
      .maybeSingle();

    if (orderError || !orderData) {
      logRejection(requestId, "order_not_found", { subjectId, tenantId });
      try {
        await admin.rpc("finalize_scan_event", {
          p_id: scanEventId,
          p_outcome: "rejected",
          p_reason: "not_found",
          p_from_status: null,
          p_to_status: null,
          p_meta: JSON.stringify({ codeType, action }),
        });
      } catch {
        // Non-fatal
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
    paymentStatus = ordResult.paymentStatus ?? null;
  }

  // 5. finalize_scan_event for orders (reservations already finalized above)
  if (codeType !== "reservation") {
    try {
      await admin.rpc("finalize_scan_event", {
        p_id: scanEventId,
        p_outcome: outcome,
        p_reason: reason ?? null,
        p_from_status: fromStatus ?? null,
        p_to_status: toStatus ?? null,
        p_meta: JSON.stringify({ codeType, action }),
      });
    } catch {
      // Non-fatal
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
