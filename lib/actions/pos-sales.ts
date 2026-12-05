"use server";

import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { buildSaleLines, buildSalePayment, clampLimit, isUuid, validateIdempotencyKey } from "@/lib/pos/input";
import { mapSaleResult, mapSaleSummaryRow } from "@/lib/pos/normalize";
import type { PosSaleLineInput, PosSalePaymentInput, PosSaleResult, PosSaleSummary } from "@/lib/pos/types";


export async function createPosSale(input: {
  businessId: string;
  shiftId: string;
  idempotencyKey: string;
  lines: PosSaleLineInput[];
  payment: PosSalePaymentInput;
}): Promise<PosActionResult<PosSaleResult>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");
  if (!isUuid(input.shiftId)) return posFail("invalid_input");

  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey) return posFail("invalid_input");

  const lines = buildSaleLines(input.lines);
  if (!lines.ok) return posFail("invalid_input");
  const payment = buildSalePayment(input.payment);
  if (!payment.ok) return posFail("invalid_input");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_create_sale", {
    p_business_id: input.businessId,
    p_shift_id: input.shiftId,
    p_idempotency_key: idempotencyKey,
    p_lines: lines.value,
    p_payment: payment.value,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("createPosSale", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const mapped = mapSaleResult(data);
  if (!mapped) {
    console.error("[createPosSale] code=invalid_shape hint=none");
    return posFail("generic_error");
  }
  return posOk(mapped);
}

export async function listPosSalesForShift(input: {
  businessId: string;
  shiftId: string;
  limit?: number;
}): Promise<PosActionResult<PosSaleSummary[]>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");
  if (!isUuid(input.shiftId)) return posFail("invalid_input");

  const limit = clampLimit(input.limit, 1, 100, 50);

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase
    .from("pos_sales")
    .select("id, receipt_number, status, currency, subtotal_minor::text, discount_minor::text, tax_minor::text, total_minor::text, amount_paid_minor::text, change_due_minor::text, sold_at")
    .eq("business_id", input.businessId)
    .eq("shift_id", input.shiftId)
    .order("sold_at", { ascending: false })
    .limit(limit);

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("listPosSalesForShift", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rows = Array.isArray(data) ? data : [];
  const out: PosSaleSummary[] = [];
  for (const row of rows) {
    const mapped = mapSaleSummaryRow(row);
    if (!mapped) {
      console.error("[listPosSalesForShift] code=invalid_shape hint=none");
      return posFail("generic_error");
    }
    out.push(mapped);
  }
  return posOk(out);
}

