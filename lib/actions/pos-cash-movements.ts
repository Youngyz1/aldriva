"use server";

import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { isUuid, validateIdempotencyKey } from "@/lib/pos/input";
import { parseOpeningFloat } from "@/lib/pos/open-shift-input";
import { normalizeVoidReason } from "@/lib/pos/void-input";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { formatReceiptDate } from "@/lib/pos/receipt-view";

export type PosCashMovement = {
  id: string;
  shiftId: string;
  type: "pay_in" | "pay_out";
  amountMinor: string;
  amount: string;
  reason: string;
  actorUserId: string;
  createdAt: string;
};

function asText(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export async function recordPosCashMovement(input: {
  businessId: string;
  shiftId: string;
  type: "pay_in" | "pay_out";
  amount: string;
  currency: string;
  reason: string;
  idempotencyKey: string;
}): Promise<PosActionResult<{ id: string; shiftId: string; type: "pay_in" | "pay_out"; amountMinor: string; replayed: boolean }>> {
  if (!isUuid(input.businessId) || !isUuid(input.shiftId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  if (input.type !== "pay_in" && input.type !== "pay_out") return posFail("invalid_input");
  const parsedAmount = parseOpeningFloat(input.amount, input.currency);
  if (!parsedAmount.ok || BigInt(parsedAmount.minor) <= BigInt(0)) return posFail("invalid_input");

  const reason = normalizeVoidReason(input.reason);
  if (!reason) return posFail("invalid_input");
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey) return posFail("invalid_input");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_record_cash_movement", {
    p_business_id: input.businessId,
    p_shift_id: input.shiftId,
    p_type: input.type,
    p_amount_minor: parsedAmount.minor,
    p_reason: reason,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("recordPosCashMovement", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rec = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
  const id = asText(rec?.id);
  const shiftId = asText(rec?.shift_id);
  const type = rec?.type === "pay_in" || rec?.type === "pay_out" ? rec.type : null;
  const amountMinor = asText(rec?.amount_minor);
  const replayed = rec?.replayed === true;
  if (!id || !shiftId || !type || !amountMinor) {
    console.error("[recordPosCashMovement] code=invalid_shape hint=none");
    return posFail("generic_error");
  }
  return posOk({ id, shiftId, type, amountMinor, replayed });
}

export async function listPosCashMovementsForShift(input: {
  businessId: string;
  shiftId: string;
  currency: string;
  limit?: number;
}): Promise<PosActionResult<PosCashMovement[]>> {
  if (!isUuid(input.businessId) || !isUuid(input.shiftId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  const limit = typeof input.limit === "number" && Number.isInteger(input.limit) && input.limit > 0 && input.limit <= 200
    ? input.limit
    : 100;

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase
    .from("pos_cash_movements")
    .select("id,shift_id,type,amount_minor::text,reason,actor_user_id,created_at")
    .eq("business_id", input.businessId)
    .eq("shift_id", input.shiftId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("listPosCashMovementsForShift", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const out: PosCashMovement[] = [];
  for (const row of (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>) {
    const id = asText(row.id);
    const shiftId = asText(row.shift_id);
    const type = row.type === "pay_in" || row.type === "pay_out" ? row.type : null;
    const amountMinor = asText(row.amount_minor);
    const reason = asText(row.reason);
    const actorUserId = asText(row.actor_user_id);
    const createdAt = asText(row.created_at);
    if (!id || !shiftId || !type || !amountMinor || !reason || !actorUserId || !createdAt) {
      console.error("[listPosCashMovementsForShift] code=invalid_shape hint=none");
      return posFail("generic_error");
    }
    out.push({
      id,
      shiftId,
      type,
      amountMinor,
      amount: formatMinorForDisplay(amountMinor, input.currency) ?? `${amountMinor} ${input.currency}`,
      reason,
      actorUserId,
      createdAt: formatReceiptDate(createdAt) ?? createdAt,
    });
  }
  return posOk(out);
}
