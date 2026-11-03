import { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { Actor, ScanReservationResult } from "./types";

export async function runReservationScanAction({
  admin,
  actor,
  reservationId,
  tenantId,
  action,
  scanEventId,
}: {
  admin: ReturnType<typeof createSupabaseAdmin>;
  actor: Actor;
  reservationId: string;
  tenantId: string;
  action: "seat" | "no_show";
  scanEventId: string;
}): Promise<ScanReservationResult> {
  const actorUserId = actor.kind === "user" ? actor.userId : null;

  const p_actor = JSON.stringify({
    userId: actorUserId,
    workerId: null,
    staffMemberId: null,
  });

  const { data, error } = await admin.rpc("scan_reservation_action", {
    p_tenant_id: tenantId,
    p_reservation_id: reservationId,
    p_action: action,
    p_scan_event_id: scanEventId,
    p_actor: p_actor,
  });

  if (error) {
    return {
      ok: false,
      outcome: "rejected",
      fromStatus: "",
      toStatus: null,
      reason: error.message ?? "db_error",
    };
  }

  const result = (data as any[])?.[0] as {
    outcome: string;
    from_status: string;
    to_status: string | null;
    reason: string | null;
    payment_status: string | null;
    branch_id: string | null;
  } | null;

  if (!result) {
    return {
      ok: false,
      outcome: "rejected",
      fromStatus: "",
      toStatus: null,
      reason: "not_found",
    };
  }

  const outcome = result.outcome === "success" ? "success" : result.outcome;
  const ok = result.outcome === "success" || result.outcome === "already_done";

  return {
    ok,
    outcome: outcome as ScanReservationResult["outcome"],
    fromStatus: result.from_status,
    toStatus: result.to_status,
    reason: result.reason ?? null,
    paymentStatus: result.payment_status ?? null,
    branchId: result.branch_id ?? null,
  };
}
