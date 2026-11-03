import type { OrderStatus, OrderRowRecord } from "@/lib/orders/transition-core";
import {
  PICKUP_TRANSITION_GRAPH,
  DELIVERY_TRANSITION_GRAPH,
  DINE_IN_TRANSITION_GRAPH,
} from "@/lib/orders/transition-graphs";
import {
  executeOrderStatusTransitionCore,
  type UpdateOrderStatusInput,
} from "@/lib/orders/transition-core";
import type { Actor, ScanOrderInput, ScanOrderResult, ScanAction } from "./types";

const ADMIN_ROLES = ["owner", "admin", "manager"];

function isAdminActor(actor: Actor): boolean {
  return actor.kind === "user";
}

function getCourierActor(actor: Actor): { workerId: string; role: string } | null {
  if (actor.kind === "worker") {
    return { workerId: actor.workerId, role: actor.role };
  }
  return null;
}

function paymentGated(nextStatus: OrderStatus): boolean {
  return ["accepted", "preparing", "ready", "picked_up", "out_for_delivery"].includes(nextStatus as OrderStatus);
}

function isTerminalSuccess(nextStatus: OrderStatus): boolean {
  return nextStatus === "completed" || nextStatus === "delivered";
}

function mapCoreError(error: string): { outcome: ScanOrderResult["outcome"]; reason: string } {
  switch (error) {
    case "order_already_updated":
      return { outcome: "conflict", reason: "status_changed" };
    case "payment_collection_required":
    case "online_payment_required":
      return { outcome: "rejected", reason: error };
    default:
      return { outcome: "rejected", reason: error };
  }
}

function alreadyDoneOrRejected(
  fromStatus: OrderStatus,
  targetStatus: OrderStatus,
): ScanOrderResult {
  if (fromStatus === targetStatus) {
    return { ok: true, outcome: "already_done", fromStatus, toStatus: targetStatus, reason: null };
  }
  return { ok: false, outcome: "rejected", fromStatus, toStatus: targetStatus, reason: "invalid_transition" };
}

export async function runOrderScanAction(input: ScanOrderInput): Promise<ScanOrderResult> {
  const { admin, actor, order, organizerId, action, cashCollected, scanEventId } = input;
  const fromStatus = order.status as OrderStatus;
  const fulfilment_type = order.fulfilment_type as "pickup" | "delivery" | "dine_in";
  const payment_method = order.payment_method;
  const payment_status = order.payment_status;
  const business_id = order.business_id ?? null;

  // Determine target status and actor requirements per the edge matrix.
  let nextStatus: OrderStatus;
  let requireCourier = false;
  let adminOnly = false;

  if (action === "pick_up") {
    if (fulfilment_type === "pickup" || fulfilment_type === "dine_in") {
      // pick_up on pickup/dine_in: ready -> completed
      if (fromStatus !== "ready") {
        return alreadyDoneOrRejected(fromStatus, "completed" as OrderStatus);
      }
      nextStatus = "completed";
      adminOnly = true;
    } else if (fulfilment_type === "delivery") {
      // pick_up on delivery: ready -> picked_up, courier required
      if (fromStatus !== "ready") {
        return alreadyDoneOrRejected(fromStatus, "picked_up" as OrderStatus);
      }
      nextStatus = "picked_up";
      requireCourier = true;
    } else {
      return { ok: false, outcome: "rejected", fromStatus, toStatus: fromStatus, reason: "fulfilment_not_supported" };
    }
  } else if (action === "deliver") {
    if (fulfilment_type !== "delivery") {
      return { ok: false, outcome: "rejected", fromStatus, toStatus: fromStatus, reason: "fulfilment_not_supported" };
    }
    // deliver on delivery: picked_up or out_for_delivery -> delivered
    if (fromStatus !== "picked_up" && fromStatus !== "out_for_delivery") {
      return alreadyDoneOrRejected(fromStatus, "delivered" as OrderStatus);
    }
    nextStatus = "delivered";
    requireCourier = true;
  } else if (action === "refund") {
    return { ok: false, outcome: "rejected", fromStatus, toStatus: fromStatus, reason: "action_not_supported" };
  } else {
    return { ok: false, outcome: "rejected", fromStatus, toStatus: fromStatus, reason: "action_not_supported" };
  }

  // Admin-only check for pickup/dine_in pick_up -> completed
  if (adminOnly && actor.kind !== "user") {
    return { ok: false, outcome: "rejected", fromStatus, toStatus: nextStatus, reason: "courier_required" };
  }

  // Courier requirement check
  if (requireCourier) {
    const courier = getCourierActor(actor);
    if (!courier || courier.role !== "courier") {
      return { ok: false, outcome: "rejected", fromStatus, toStatus: nextStatus, reason: "courier_required" };
    }
    if (order.courier_worker_id && courier.workerId !== order.courier_worker_id) {
      return { ok: false, outcome: "rejected", fromStatus, toStatus: nextStatus, reason: "courier_required" };
    }
  }

  // Payment gate check
  if (paymentGated(nextStatus) && payment_status !== "paid") {
    if (payment_method === "online") {
      return { ok: false, outcome: "rejected", fromStatus, toStatus: nextStatus, reason: "payment_required" };
    }
    // Non-online and unpaid: require cashCollected===true
    if (!cashCollected) {
      return { ok: false, outcome: "rejected", fromStatus, toStatus: nextStatus, reason: "cash_confirmation_required" };
    }
  }

  // Idempotency: already at target status
  if (fromStatus === nextStatus) {
    return { ok: true, outcome: "already_done", fromStatus, toStatus: nextStatus, reason: null };
  }

  // Verify against transition graphs
  const graph =
    fulfilment_type === "delivery"
      ? DELIVERY_TRANSITION_GRAPH
      : fulfilment_type === "dine_in"
        ? DINE_IN_TRANSITION_GRAPH
        : PICKUP_TRANSITION_GRAPH;
  const allowed = graph[fromStatus] || [];
  if (!allowed.includes(nextStatus)) {
    return { ok: false, outcome: "invalid_transition", fromStatus, toStatus: nextStatus, reason: "invalid_transition" };
  }

  // Execute through the core with CAS
  const coreInput: UpdateOrderStatusInput = {
    orderId: order.id,
    organizerId: organizerId,
    expectedCurrentStatus: fromStatus,
    nextStatus,
    historyNote: "Scanned",
    markPaymentCollected: cashCollected && payment_status !== "paid" && isTerminalSuccess(nextStatus),
  };

  // workerAttribution for worker actors
  let workerAttribution: { workerId: string; workerName: string } | undefined;
  if (actor.kind === "worker") {
    workerAttribution = { workerId: actor.workerId, workerName: actor.name ?? "" };
  }

  const result = await executeOrderStatusTransitionCore(
    coreInput,
    admin,
    actor.kind === "user" ? actor.userId : null,
    order,
    true,
    true,
    workerAttribution,
    [],
    business_id ?? undefined,
  );

  if (result.success) {
    return {
      ok: true,
      outcome: "success",
      fromStatus,
      toStatus: result.nextStatus,
      reason: null,
      paymentStatus: result.paymentStatus ?? null,
    };
  }

  const mapped = mapCoreError(result.error ?? "db_error");
  return {
    ok: false,
    outcome: mapped.outcome,
    fromStatus,
    toStatus: nextStatus,
    reason: mapped.reason,
  };
}
