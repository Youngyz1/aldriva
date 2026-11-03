import type { OrderStatus } from "@/lib/orders/transition-core";
import type { ReservationStatus } from "@/lib/actions/reservations";

export type ScanAction = "pick_up" | "deliver" | "seat" | "no_show" | "refund";

export type ScanOutcome =
  | "success"
  | "already_done"
  | "rejected"
  | "conflict"
  | "invalid_transition"
  | "action_not_supported"
  | "fulfilment_not_supported";

export type ScanErrorCode =
  | "payment_required"
  | "cash_confirmation_required"
  | "courier_required"
  | "status_changed"
  | "payment_collection_required"
  | "online_payment_required"
  | "order_already_updated"
  | "client_scan_id_reused"
  | "too_early"
  | "reason_required"
  | "not_found"
  | "forbidden";

export interface ActorUser {
  kind: "user";
  userId: string;
}

export interface ActorWorker {
  kind: "worker";
  workerId: string;
  role: string;
  name: string | null;
}

export interface ActorToken {
  kind: "token";
  scope: { tenantId: string; businessId?: string | null; branchId?: string | null };
}

export type Actor = ActorUser | ActorWorker | ActorToken;

export interface ScanOrderInput {
  admin: ReturnType<typeof import("@/lib/supabase-admin").createSupabaseAdmin>;
  actor: Actor;
  order: import("@/lib/orders/transition-core").OrderRowRecord;
  organizerId: string;
  action: ScanAction;
  cashCollected: boolean;
  scanEventId: string;
}

export interface ScanOrderResult {
  ok: boolean;
  outcome: ScanOutcome;
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  reason: string | null;
  paymentStatus?: string | null;
}

export interface ScanReservationResult {
  ok: boolean;
  outcome: string;
  fromStatus: string;
  toStatus: string | null;
  reason: string | null;
  paymentStatus?: string | null;
  branchId?: string | null;
}

export interface ScanResult {
  ok: boolean;
  outcome: ScanOutcome;
  codeType: "order" | "reservation" | "ticket";
  action: ScanAction;
  fromStatus: string | null;
  toStatus: string | null;
  eventId: string | null;
  reason?: string | null;
}

export interface ScanRouteInput {
  code: string;
  action: ScanAction;
  clientScanId?: string | null;
  clientScannedAt?: string | null;
  deviceId?: string | null;
  cashCollected?: boolean;
}

export interface ScanRejection {
  reason: string;
  status: number;
  body: { error: string; reason?: string };
}
