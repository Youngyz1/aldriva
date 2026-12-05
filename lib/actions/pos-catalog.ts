"use server";

import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { isUuid, cleanQuery, clampLimit, clampOffset } from "@/lib/pos/input";
import { mapCatalogResult } from "@/lib/pos/normalize";
import type { PosCatalog } from "@/lib/pos/types";


export async function listPosCatalog(input: {
  businessId: string;
  registerId: string;
  query?: string | null;
  limit?: number;
  offset?: number;
}): Promise<PosActionResult<PosCatalog>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  if (!isUuid(input.registerId)) return posFail("invalid_input");

  const query = cleanQuery(input.query ?? null);
  const limit = clampLimit(input.limit, 1, 50, 50);
  const offset = clampOffset(input.offset ?? 0, 0, 100000);

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_sellable_catalog", {
    p_business_id: input.businessId,
    p_register_id: input.registerId,
    p_query: query,
    p_limit: limit,
    p_offset: offset,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("listPosCatalog", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const mapped = mapCatalogResult(data);
  if (!mapped) {
    console.error("[listPosCatalog] code=invalid_shape hint=none");
    return posFail("generic_error");
  }
  return posOk(mapped);
}


