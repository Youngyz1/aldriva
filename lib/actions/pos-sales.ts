"use server";

import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosAccess } from "@/lib/staff/pos-access-server";
import { logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { buildSaleLines, buildSalePayment, clampLimit, isUuid, validateIdempotencyKey } from "@/lib/pos/input";
import { normalizeVoidReason } from "@/lib/pos/void-input";
import { mapSaleResult, mapSaleSummaryRow } from "@/lib/pos/normalize";
import { mapReceiptData, type PosReceiptData } from "@/lib/pos/receipt";
import { readBusinessNameForReceipt } from "@/lib/pos/receipt-business-server";
import type { PosRefundLine, PosRefundSaleData, PosSaleLineInput, PosSalePaymentInput, PosSaleResult, PosSaleSummary } from "@/lib/pos/types";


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

export async function getPosSaleReceipt(input: {
  businessId: string;
  saleId: string;
}): Promise<PosActionResult<PosReceiptData>> {
  if (!isUuid(input.businessId) || !isUuid(input.saleId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  // POS gate before any other read: the session client is only trusted after
  // the caller is confirmed to hold pos.view for this business.
  const access = await getPosAccess(input.businessId);
  if (!access.canView) return posFail("not_allowed");

  const supabase = await createSupabaseServer();

  const { data: sale, error: saleError } = await supabase
    .from("pos_sales")
    .select("id, receipt_number, status, currency, prices_include_tax, subtotal_minor::text, discount_minor::text, tax_minor::text, tip_minor::text, total_minor::text, amount_paid_minor::text, change_due_minor::text, sold_at")
    .eq("id", input.saleId)
    .eq("business_id", input.businessId)
    .maybeSingle();

  if (saleError) {
    const mapped = mapPosError(saleError);
    if (mapped.code === "pos_unknown") logPosError("getPosSaleReceipt", saleError);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }
  if (!sale) return posFail("not_allowed");

  // line_no is the stable printed order (UNIQUE (sale_id, line_no)).
  const { data: itemRows, error: itemsError } = await supabase
    .from("pos_sale_items")
    .select("item_kind, name_snapshot, quantity::text, unit_price_minor::text, discount_minor::text, gross_minor::text, net_minor::text, line_total_minor::text, tax_minor::text")
    .eq("sale_id", input.saleId)
    .eq("business_id", input.businessId)
    .order("line_no", { ascending: true });

  if (itemsError) {
    const mapped = mapPosError(itemsError);
    if (mapped.code === "pos_unknown") logPosError("getPosSaleReceipt", itemsError);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const { data: paymentRows, error: paymentsError } = await supabase
    .from("pos_sale_payments")
    .select("method, amount_minor::text, tendered_minor::text, change_minor::text")
    .eq("sale_id", input.saleId)
    .eq("business_id", input.businessId)
    .order("created_at", { ascending: true });

  if (paymentsError) {
    const mapped = mapPosError(paymentsError);
    if (mapped.code === "pos_unknown") logPosError("getPosSaleReceipt", paymentsError);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  // Only after every sale read succeeded does the narrow business-name read run.
  const businessName = await readBusinessNameForReceipt(input.businessId);

  const items = (Array.isArray(itemRows) ? itemRows : []).map((row) => ({
    kind: row.item_kind,
    name: row.name_snapshot,
    quantity: row.quantity,
    unitPriceMinor: row.unit_price_minor,
    discountMinor: row.discount_minor,
    grossMinor: row.gross_minor,
    netMinor: row.net_minor,
    lineTotalMinor: row.line_total_minor,
    taxMinor: row.tax_minor,
  }));

  const payments = (Array.isArray(paymentRows) ? paymentRows : []).map((row) => ({
    method: row.method,
    amountMinor: row.amount_minor,
    tenderedMinor: row.tendered_minor,
    changeMinor: row.change_minor,
  }));

  const mapped = mapReceiptData(sale, items, payments, businessName);
  if (!mapped) {
    console.error("[getPosSaleReceipt] code=invalid_shape hint=none");
    return posFail("generic_error");
  }
  return posOk(mapped);
}



export async function voidPosSale(input: {
  businessId: string;
  saleId: string;
  reason: string;
  idempotencyKey: string;
}): Promise<PosActionResult<{ id: string; status: string; replayed: boolean }>> {
  if (!isUuid(input.businessId) || !isUuid(input.saleId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  const reason = normalizeVoidReason(input.reason);
  if (!reason) return posFail("invalid_input");
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey) return posFail("invalid_input");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_void_sale", {
    p_business_id: input.businessId,
    p_sale_id: input.saleId,
    p_reason: reason,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("voidPosSale", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rec = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
  const id = typeof rec?.id === "string" ? rec.id : null;
  const status = typeof rec?.status === "string" ? rec.status : null;
  const replayed = rec?.replayed === true;
  if (!id || !status) {
    console.error("[voidPosSale] code=invalid_shape hint=none");
    return posFail("generic_error");
  }

  return posOk({ id, status, replayed });
}

function asText(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export async function getPosSaleForRefund(input: {
  businessId: string;
  saleId: string;
}): Promise<PosActionResult<PosRefundSaleData>> {
  if (!isUuid(input.businessId) || !isUuid(input.saleId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  const access = await getPosAccess(input.businessId);
  if (!access.canView) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  const { data: sale, error: saleError } = await supabase
    .from("pos_sales")
    .select("id, receipt_number, status, currency, branch_id")
    .eq("id", input.saleId)
    .eq("business_id", input.businessId)
    .maybeSingle();

  if (saleError) {
    const mapped = mapPosError(saleError);
    if (mapped.code === "pos_unknown") logPosError("getPosSaleForRefund.sale", saleError);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }
  if (!sale) return posFail("not_allowed");

  const saleRow = sale as Record<string, unknown>;
  const saleId = asText(saleRow.id);
  const receiptNumber = asText(saleRow.receipt_number);
  const status = asText(saleRow.status);
  const currency = asText(saleRow.currency);
  const branchId = typeof saleRow.branch_id === "string" ? saleRow.branch_id : saleRow.branch_id === null ? null : null;
  if (!saleId || !receiptNumber || !status || !currency) {
    console.error("[getPosSaleForRefund] code=invalid_shape hint=none");
    return posFail("generic_error");
  }

  const { data: itemRows, error: itemsError } = await supabase
    .from("pos_sale_items")
    .select("id, line_no, item_kind, name_snapshot, quantity::text, line_total_minor::text")
    .eq("sale_id", input.saleId)
    .eq("business_id", input.businessId)
    .order("line_no", { ascending: true });

  if (itemsError) {
    const mapped = mapPosError(itemsError);
    if (mapped.code === "pos_unknown") logPosError("getPosSaleForRefund.items", itemsError);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const { data: refundRows, error: refundError } = await supabase
    .from("pos_refund_lines")
    .select("sale_item_id")
    .eq("sale_id", input.saleId)
    .eq("business_id", input.businessId);
  const refunded = new Set<string>();
  if (refundError) {
    // Pre-migration-322 environments may not have pos_refund_lines; treat as no refunded lines.
    if ((refundError as { code?: string }).code !== "42P01") {
      const mapped = mapPosError(refundError);
      if (mapped.code === "pos_unknown") logPosError("getPosSaleForRefund.refunds", refundError);
      return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
    }
  } else {
    for (const row of (Array.isArray(refundRows) ? refundRows : []) as Array<Record<string, unknown>>) {
      const id = asText(row.sale_item_id);
      if (id) refunded.add(id);
    }
  }

  const { data: paymentRows, error: paymentsError } = await supabase
    .from("pos_sale_payments")
    .select("method")
    .eq("sale_id", input.saleId)
    .eq("business_id", input.businessId)
    .eq("status", "captured");
  if (paymentsError) {
    const mapped = mapPosError(paymentsError);
    if (mapped.code === "pos_unknown") logPosError("getPosSaleForRefund.payments", paymentsError);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }
  const methods = Array.from(new Set((Array.isArray(paymentRows) ? paymentRows : [])
    .map((r) => asText((r as Record<string, unknown>).method))
    .filter((m): m is string => !!m)));

  const lines: PosRefundLine[] = [];
  for (const row of (Array.isArray(itemRows) ? itemRows : []) as Array<Record<string, unknown>>) {
    const id = asText(row.id);
    const lineNo = typeof row.line_no === "number" ? row.line_no : null;
    const kind = asText(row.item_kind);
    const name = asText(row.name_snapshot);
    const quantity = asText(row.quantity);
    const lineTotalMinor = asText(row.line_total_minor);
    if (!id || lineNo === null || !kind || !name || !quantity || !lineTotalMinor) {
      console.error("[getPosSaleForRefund] code=invalid_line_shape hint=none");
      return posFail("generic_error");
    }
    lines.push({ id, lineNo, kind, name, quantity, lineTotalMinor, refunded: refunded.has(id) });
  }

  return posOk({ saleId, receiptNumber, status, currency, branchId, lines, paymentMethods: methods });
}

export async function refundPosSale(input: {
  businessId: string;
  saleId: string;
  shiftId: string;
  lineIds: string[];
  method: string;
  reason: string;
  idempotencyKey: string;
}): Promise<PosActionResult<{ id: string; saleId: string; status: string; amountMinor: string; replayed: boolean }>> {
  if (!isUuid(input.businessId) || !isUuid(input.saleId) || !isUuid(input.shiftId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  const reason = normalizeVoidReason(input.reason);
  if (!reason) return posFail("invalid_input");
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey) return posFail("invalid_input");
  if (!Array.isArray(input.lineIds) || input.lineIds.length < 1 || !input.lineIds.every(isUuid)) return posFail("invalid_input");
  const method = typeof input.method === "string" ? input.method : "";
  if (!method) return posFail("invalid_input");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_refund_sale", {
    p_business_id: input.businessId,
    p_sale_id: input.saleId,
    p_shift_id: input.shiftId,
    p_line_ids: input.lineIds,
    p_method: method,
    p_reason: reason,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("refundPosSale", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rec = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
  const id = asText(rec?.id);
  const saleId = asText(rec?.sale_id);
  const status = asText(rec?.status);
  const amountMinor = asText(rec?.amount_minor);
  const replayed = rec?.replayed === true;
  if (!id || !saleId || !status || !amountMinor) {
    console.error("[refundPosSale] code=invalid_shape hint=none");
    return posFail("generic_error");
  }
  return posOk({ id, saleId, status, amountMinor, replayed });
}
