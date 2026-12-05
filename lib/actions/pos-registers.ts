"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { isUuid } from "@/lib/pos/input";
import { mapBranchOption, mapLocationOption, mapRegisterRow } from "@/lib/pos/normalize";
import type { PosBranchOption, PosLocationOption, PosRegister, PosRegisterFormOptions } from "@/lib/pos/types";


export async function listPosRegisters(businessId: string): Promise<PosActionResult<PosRegister[]>> {
  if (!isUuid(businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase
    .from("pos_registers")
    .select("id, business_id, branch_id, default_location_id, code, name, status, created_at, updated_at")
    .eq("business_id", businessId)
    .order("code", { ascending: true });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("listPosRegisters", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rows = Array.isArray(data) ? data : [];
  const out: PosRegister[] = [];
  for (const row of rows) {
    const mapped = mapRegisterRow(row);
    if (!mapped) {
      console.error("[listPosRegisters] code=invalid_shape hint=none");
      return posFail("generic_error");
    }
    out.push(mapped);
  }
  return posOk(out);
}

export async function createPosRegister(input: {
  businessId: string;
  branchId: string | null;
  defaultLocationId: string;
  code: string;
  name: string;
}): Promise<PosActionResult<{ id: string; code: string; name: string; status: string; branchId: string | null; defaultLocationId: string | null }>> {
  const businessId = input.businessId;
  if (!isUuid(businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return posFail("not_allowed");

  const branchId = input.branchId;
  const defaultLocationId = input.defaultLocationId;
  const code = typeof input.code === "string" ? input.code.trim() : "";
  const name = typeof input.name === "string" ? input.name.trim() : "";

  if (!isUuid(defaultLocationId)) return posFail("invalid_input");
  if (branchId !== null && !isUuid(branchId)) return posFail("invalid_input");
  if (!code || !name) return posFail("invalid_input");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_create_register", {
    p_business_id: businessId,
    p_branch_id: branchId,
    p_default_location_id: defaultLocationId,
    p_code: code,
    p_name: name,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("createPosRegister", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rec = typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  const id = typeof rec?.id === "string" ? rec.id : null;
  const outCode = typeof rec?.code === "string" ? rec.code : null;
  const outName = typeof rec?.name === "string" ? rec.name : null;
  const outStatus = typeof rec?.status === "string" ? rec.status : null;
  const outBranch = rec?.branch_id === null || typeof rec?.branch_id === "string" ? (rec?.branch_id as string | null) : undefined;
  const outLoc = rec?.default_location_id === null || typeof rec?.default_location_id === "string" ? (rec?.default_location_id as string | null) : undefined;
  if (!id || !outCode || !outName || !outStatus || outBranch === undefined || outLoc === undefined) {
    console.error("[createPosRegister] code=invalid_shape hint=none");
    return posFail("generic_error");
  }

  revalidatePath(`/dashboard/businesses/${businessId}/pos`);
  return posOk({
    id,
    code: outCode,
    name: outName,
    status: outStatus,
    branchId: outBranch,
    defaultLocationId: outLoc,
  });
}

export async function listPosRegisterFormOptions(businessId: string): Promise<PosActionResult<PosRegisterFormOptions>> {
  if (!isUuid(businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  const { data: canManageData, error: canManageError } = await supabase.rpc("pos_can_manage", {
    p_business_id: businessId,
    p_branch_id: null,
  });
  if (canManageError || canManageData !== true) {
    if (canManageError) logPosError("listPosRegisterFormOptions:permission", canManageError);
    return posFail("pos_forbidden");
  }

  const [locationsRes, branchesRes] = await Promise.all([
    supabase
      .from("inventory_locations")
      .select("id, name, branch_id, is_default")
      .eq("business_id", businessId)
      .eq("status", "active")
      .order("name", { ascending: true })
      .limit(200),
    supabase
      .from("business_branches")
      .select("id, label")
      .eq("business_id", businessId)
      .eq("status", "active")
      .order("label", { ascending: true })
      .limit(200),
  ]);

  if (locationsRes.error) {
    const mapped = mapPosError(locationsRes.error);
    if (mapped.code === "pos_unknown") logPosError("listPosRegisterFormOptions:locations", locationsRes.error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  if (branchesRes.error) {
    logPosError("listPosRegisterFormOptions:branches", branchesRes.error);
  }

  const locations: PosLocationOption[] = [];
  for (const row of (locationsRes.data ?? []) as unknown[]) {
    const mapped = mapLocationOption(row);
    if (!mapped) {
      console.error("[listPosRegisterFormOptions] code=invalid_shape hint=locations");
      return posFail("generic_error");
    }
    locations.push(mapped);
  }

  const branches: PosBranchOption[] = [];
  if (!branchesRes.error) {
    for (const row of (branchesRes.data ?? []) as unknown[]) {
      const mapped = mapBranchOption(row);
      if (!mapped) {
        console.error("[listPosRegisterFormOptions] code=invalid_shape hint=branches");
        return posFail("generic_error");
      }
      branches.push(mapped);
    }
  }

  return posOk({ locations, branches });
}
