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

export type OpenPosShiftManagerRow = {
  id: string;
  registerId: string;
  registerName: string;
  registerCode: string;
  branchId: string | null;
  cashierUserId: string;
  openedAt: string;
  openingFloatMinor: string;
  currency: string;
};

// Manager view: open shifts in scope. RLS limits rows; we additionally require
// manager/shift-manage permission so cashiers do not see other cashiers' shifts.
// No expected cash is returned (blind count).
export async function listOpenPosShiftsForManager(input: {
  businessId: string;
}): Promise<PosActionResult<OpenPosShiftManagerRow[]>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return posFail("not_allowed");

  // Manager gate. Business-wide first; then branch-scoped manager.
  const [{ data: canManage }, { data: canShiftManage }] = await Promise.all([
    supabase.rpc("pos_can_manage", { p_business_id: input.businessId, p_branch_id: null }),
    supabase.rpc("staff_has_permission", {
      p_business_id: input.businessId,
      p_permission_key: "pos.shift.manage",
      p_branch_id: null,
    }),
  ]);
  let isManager = canManage === true || canShiftManage === true;
  if (!isManager) {
    // Branch-scoped manager: check own branch.
    const { data: me } = await supabase
      .from("staff_members")
      .select("branch_id")
      .eq("business_id", input.businessId)
      .eq("auth_user_id", userData.user.id)
      .eq("status", "active")
      .maybeSingle();
    const branchId = (me as { branch_id?: string | null } | null)?.branch_id ?? null;
    if (branchId) {
      const [{ data: canManageBranch }, { data: canShiftManageBranch }] = await Promise.all([
        supabase.rpc("pos_can_manage", { p_business_id: input.businessId, p_branch_id: branchId }),
        supabase.rpc("staff_has_permission", {
          p_business_id: input.businessId,
          p_permission_key: "pos.shift.manage",
          p_branch_id: branchId,
        }),
      ]);
      isManager = canManageBranch === true || canShiftManageBranch === true;
    }
  }
  if (!isManager) return posOk([]);

  const { data, error } = await supabase
    .from("pos_shifts")
    .select("id, register_id, branch_id, cashier_user_id, opened_at, currency, opening_float_minor::text, pos_registers!inner(name,code)")
    .eq("business_id", input.businessId)
    .eq("status", "open")
    .order("opened_at", { ascending: false })
    .limit(100);

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("listOpenPosShiftsForManager", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rows = (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
  const out: OpenPosShiftManagerRow[] = [];
  for (const row of rows) {
    const id = typeof row.id === "string" ? row.id : null;
    const registerId = typeof row.register_id === "string" ? row.register_id : null;
    const openedAt = typeof row.opened_at === "string" ? row.opened_at : null;
    const cashierUserId = typeof row.cashier_user_id === "string" ? row.cashier_user_id : null;
    const currency = typeof row.currency === "string" ? row.currency : null;
    const openingFloatMinor = typeof row.opening_float_minor === "string" ? row.opening_float_minor : String(row.opening_float_minor ?? "");
    const branchId = typeof row.branch_id === "string" ? row.branch_id : row.branch_id === null ? null : undefined;
    const reg = row.pos_registers as Record<string, unknown> | null;
    const registerName = reg && typeof reg.name === "string" ? reg.name : null;
    const registerCode = reg && typeof reg.code === "string" ? reg.code : null;
    if (!id || !registerId || !openedAt || !cashierUserId || !currency || branchId === undefined || !registerName || !registerCode) {
      console.error("[listOpenPosShiftsForManager] code=invalid_shape hint=none");
      return posFail("generic_error");
    }
    out.push({ id, registerId, registerName, registerCode, branchId, cashierUserId, openedAt, openingFloatMinor, currency });
  }
  return posOk(out);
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

export type OpenPosShiftOption = {
  id: string;
  registerId: string;
  registerName: string;
  registerCode: string;
  branchId: string | null;
  openedAt: string;
};

export async function listOpenPosShiftsForRefund(input: {
  businessId: string;
  branchId: string | null;
}): Promise<PosActionResult<OpenPosShiftOption[]>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  if (input.branchId !== null && !isUuid(input.branchId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  // Manager-only refund flow: verify manage permission for the sale branch.
  const { data: canManageData, error: canManageError } = await supabase.rpc("pos_can_manage", {
    p_business_id: input.businessId,
    p_branch_id: input.branchId,
  });
  if (canManageError) {
    const mapped = mapPosError(canManageError);
    if (mapped.code === "pos_unknown") logPosError("listOpenPosShiftsForRefund.canManage", canManageError);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }
  if (canManageData !== true) return posFail("not_allowed");

  let query = supabase
    .from("pos_shifts")
    .select("id, register_id, branch_id, opened_at, pos_registers!inner(name,code)")
    .eq("business_id", input.businessId)
    .eq("status", "open")
    .order("opened_at", { ascending: false })
    .limit(50);
  if (input.branchId === null) {
    query = query.is("branch_id", null);
  } else {
    query = query.eq("branch_id", input.branchId);
  }

  const { data, error } = await query;
  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("listOpenPosShiftsForRefund", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rows = (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
  const out: OpenPosShiftOption[] = [];
  for (const row of rows) {
    const id = typeof row.id === "string" ? row.id : null;
    const registerId = typeof row.register_id === "string" ? row.register_id : null;
    const openedAt = typeof row.opened_at === "string" ? row.opened_at : null;
    const branchId = typeof row.branch_id === "string" ? row.branch_id : row.branch_id === null ? null : undefined;
    const reg = row.pos_registers as Record<string, unknown> | null;
    const registerName = reg && typeof reg.name === "string" ? reg.name : null;
    const registerCode = reg && typeof reg.code === "string" ? reg.code : null;
    if (!id || !registerId || !openedAt || branchId === undefined || !registerName || !registerCode) {
      console.error("[listOpenPosShiftsForRefund] code=invalid_shape hint=none");
      return posFail("generic_error");
    }
    out.push({ id, registerId, registerName, registerCode, branchId, openedAt });
  }
  return posOk(out);
}
