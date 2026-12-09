"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { isUuid, validateIdempotencyKey, validateMinorText } from "@/lib/pos/input";
import { mapCloseShiftResult, mapOpenShiftResult, mapShiftRow } from "@/lib/pos/normalize";
import type { PosCloseShiftResult, PosOpenShiftResult, PosShift } from "@/lib/pos/types";


export async function getMyOpenPosShift(input: {
  businessId: string;
  registerId?: string;
}): Promise<PosActionResult<PosShift | null>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");
  if (input.registerId !== undefined && !isUuid(input.registerId)) return posFail("invalid_input");

  const supabase = await createSupabaseServer();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return posFail("not_allowed");

  let query = supabase
    .from("pos_shifts")
    .select("id, business_id, register_id, branch_id, cashier_user_id, staff_member_id, status, currency, opening_float_minor::text, opened_at, closed_at")
    .eq("business_id", input.businessId)
    .eq("status", "open")
    .eq("cashier_user_id", userData.user.id)
    .limit(1);

  if (input.registerId) {
    query = query.eq("register_id", input.registerId);
  }

  const { data, error } = await query.maybeSingle();
  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("getMyOpenPosShift", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }
  if (!data) return posOk(null);
  const mapped = mapShiftRow(data);
  if (!mapped) {
    console.error("[getMyOpenPosShift] code=invalid_shape hint=none");
    return posFail("generic_error");
  }
  return posOk(mapped);
}

export async function listMyOpenPosShifts(input: {
  businessId: string;
}): Promise<PosActionResult<PosShift[]>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return posFail("not_allowed");

  const { data, error } = await supabase
    .from("pos_shifts")
    .select("id, business_id, register_id, branch_id, cashier_user_id, staff_member_id, status, currency, opening_float_minor::text, opened_at, closed_at")
    .eq("business_id", input.businessId)
    .eq("status", "open")
    .eq("cashier_user_id", userData.user.id)
    .order("opened_at", { ascending: false })
    .limit(50);

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("listMyOpenPosShifts", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rows = Array.isArray(data) ? data : [];
  const out: PosShift[] = [];
  for (const row of rows) {
    const mapped = mapShiftRow(row);
    if (!mapped) {
      console.error("[listMyOpenPosShifts] code=invalid_shape hint=none");
      return posFail("generic_error");
    }
    out.push(mapped);
  }
  return posOk(out);
}

export async function openPosShift(input: {
  businessId: string;
  registerId: string;
  openingFloatMinor: string;
  idempotencyKey: string;
}): Promise<PosActionResult<PosOpenShiftResult>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");
  if (!isUuid(input.registerId)) return posFail("invalid_input");
  const openingFloatMinor = validateMinorText(input.openingFloatMinor);
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  if (!openingFloatMinor || !idempotencyKey) return posFail("invalid_input");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_open_shift", {
    p_business_id: input.businessId,
    p_register_id: input.registerId,
    p_opening_float_minor: openingFloatMinor,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("openPosShift", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const mapped = mapOpenShiftResult(data);
  if (!mapped) {
    console.error("[openPosShift] code=invalid_shape hint=none");
    return posFail("generic_error");
  }
  revalidatePath(`/dashboard/businesses/${input.businessId}/pos`);
  return posOk(mapped);
}

export async function closePosShift(input: {
  businessId: string;
  shiftId: string;
  countedCashMinor: string | null;
  differenceReason: string | null;
  idempotencyKey: string;
}): Promise<PosActionResult<PosCloseShiftResult>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");
  if (!isUuid(input.shiftId)) return posFail("invalid_input");
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey) return posFail("invalid_input");

  let countedCashMinor: string | null = null;
  if (input.countedCashMinor !== null && input.countedCashMinor !== undefined) {
    countedCashMinor = validateMinorText(input.countedCashMinor);
    if (!countedCashMinor) return posFail("invalid_input");
  }
  const differenceReason = typeof input.differenceReason === "string" ? input.differenceReason.trim() : null;
  const reasonValue = differenceReason && differenceReason.length > 0 ? differenceReason : null;

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_close_shift", {
    p_business_id: input.businessId,
    p_shift_id: input.shiftId,
    p_counted_cash_minor: countedCashMinor,
    p_difference_reason: reasonValue,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("closePosShift", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  // Blind count: only expose cash figures to managers.
  const { data: canManageData, error: canManageError } = await supabase.rpc("pos_can_manage", {
    p_business_id: input.businessId,
    p_branch_id: null,
  });
  const includeCashFigures = !canManageError && canManageData === true;

  const mapped = mapCloseShiftResult(data, includeCashFigures);
  if (!mapped) {
    console.error("[closePosShift] code=invalid_shape hint=none");
    return posFail("generic_error");
  }
  // No revalidate here: it would re-render the register page and unmount the closed panel.
  return posOk(mapped);
}

export async function listBusyPosRegisterIds(input: {
  businessId: string;
}): Promise<PosActionResult<string[]>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_list_busy_registers", {
    p_business_id: input.businessId,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("listBusyPosRegisterIds", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rows = Array.isArray(data) ? data : [];
  const out: string[] = [];
  for (const row of rows) {
    const rec = typeof row === "object" && row !== null && !Array.isArray(row) ? (row as Record<string, unknown>) : null;
    const id = typeof rec?.register_id === "string" ? rec.register_id : null;
    if (!id || !isUuid(id)) {
      console.error("[listBusyPosRegisterIds] code=invalid_shape hint=none");
      return posFail("generic_error");
    }
    out.push(id);
  }
  return posOk(out);
}
