"use server";

import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { clampLimit, isUuid } from "@/lib/pos/input";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { formatReceiptDate } from "@/lib/pos/receipt-view";
import { cashStatement, isSafeCursorTimestamp, resolveShiftCashierName, shiftRowView, sumPaymentsByMethod, type ShiftReportRaw, type PaymentTotals, type CashStatement, type ShiftReportRowBase, type ShiftReportRowWithCash } from "@/lib/pos/shift-report";

type ShiftStatus = "closed" | "force_closed";

export type ClosedShiftListRow = ShiftReportRowBase | ShiftReportRowWithCash;
export type ClosedShiftListResult = { rows: ClosedShiftListRow[]; nextCursor: string | null };

type ShiftListRawRow = {
  id: unknown;
  business_id: unknown;
  register_id: unknown;
  branch_id: unknown;
  cashier_user_id: unknown;
  staff_member_id: unknown;
  status: unknown;
  currency: unknown;
  opening_float_minor: unknown;
  expected_cash_minor: unknown;
  counted_cash_minor: unknown;
  cash_difference_minor: unknown;
  difference_reason: unknown;
  opened_at: unknown;
  closed_at: unknown;
  pos_registers: unknown;
};

type ShiftRowInternal = ShiftReportRaw & { branchId: string | null; cashierUserId: string; staffMemberId: string | null };

function asText(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function asNullableText(v: unknown): string | null | undefined {
  if (v === null) return null;
  if (typeof v === "string") return v;
  return undefined;
}

function asStatus(v: unknown): ShiftStatus | null {
  return v === "closed" || v === "force_closed" ? v : null;
}

function parseCursor(cursor: unknown): { closedAt: string; id: string } | null {
  if (typeof cursor !== "string" || cursor.length === 0 || cursor.length > 200) return null;
  const idx = cursor.indexOf("|");
  if (idx <= 0 || idx === cursor.length - 1) return null;
  const closedAt = cursor.slice(0, idx);
  const id = cursor.slice(idx + 1);
  if (!isSafeCursorTimestamp(closedAt)) return null;
  if (!isUuid(id)) return null;
  return { closedAt, id };
}

function makeCursor(closedAt: string, id: string): string {
  return `${closedAt}|${id}`;
}

function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || v.length < 10 || v.length > 40) return false;
  const t = new Date(v).getTime();
  return Number.isFinite(t);
}

function mapListRawRow(row: ShiftListRawRow): ShiftRowInternal | null {
  const id = asText(row.id);
  const businessId = asText(row.business_id);
  const registerId = asText(row.register_id);
  const cashierUserId = asText(row.cashier_user_id);
  const status = asStatus(row.status);
  const currency = asText(row.currency);
  const openingFloatMinor = asText(row.opening_float_minor);
  const openedAt = asText(row.opened_at);
  const closedAt = asText(row.closed_at);
  const branchId = asNullableText(row.branch_id);
  const staffMemberId = asNullableText(row.staff_member_id);
  const expectedCashMinor = asNullableText(row.expected_cash_minor);
  const countedCashMinor = asNullableText(row.counted_cash_minor);
  const cashDifferenceMinor = asNullableText(row.cash_difference_minor);
  const differenceReason = asNullableText(row.difference_reason);
  if (!id || !businessId || !registerId || !cashierUserId || !status || !currency || !openingFloatMinor || !openedAt || !closedAt) return null;
  if (branchId === undefined || staffMemberId === undefined || expectedCashMinor === undefined || countedCashMinor === undefined || cashDifferenceMinor === undefined || differenceReason === undefined) return null;

  const reg = row.pos_registers as Record<string, unknown> | null;
  const registerName = reg && typeof reg.name === "string" ? reg.name : null;
  const registerCode = reg && typeof reg.code === "string" ? reg.code : null;
  if (!registerName || !registerCode) return null;

  return {
    id,
    registerId,
    branchId,
    registerName,
    registerCode,
    status,
    currency,
    openingFloatMinor,
    expectedCashMinor,
    countedCashMinor,
    cashDifferenceMinor,
    differenceReason,
    openedAt,
    closedAt,
    cashierUserId,
    staffMemberId,
    cashierName: null,
  };
}

async function canManageByBranch(supabase: Awaited<ReturnType<typeof createSupabaseServer>>, businessId: string, branchIds: (string | null)[]): Promise<Map<string, boolean>> {
  const unique = Array.from(new Set(branchIds.map((b) => b ?? "__null__")));
  const out = new Map<string, boolean>();
  for (const key of unique) {
    const branchId = key === "__null__" ? null : key;
    const { data, error } = await supabase.rpc("pos_can_manage", {
      p_business_id: businessId,
      p_branch_id: branchId,
    });
    out.set(key, !error && data === true);
  }
  return out;
}

type CashierNameLookup = {
  byStaffMemberId: ReadonlyMap<string, string>;
  byAuthUserId: ReadonlyMap<string, string>;
};

async function loadCashierNames(
  supabase: Awaited<ReturnType<typeof createSupabaseServer>>,
  businessId: string,
  rows: Array<{ staffMemberId: string | null; cashierUserId: string }>,
): Promise<CashierNameLookup> {
  const byStaffMemberId = new Map<string, string>();
  const byAuthUserId = new Map<string, string>();

  const staffIds = Array.from(new Set(rows.map((r) => r.staffMemberId).filter((v): v is string => typeof v === "string" && v.length > 0)));
  const authUserIds = Array.from(new Set(rows.map((r) => r.cashierUserId).filter((v): v is string => typeof v === "string" && v.length > 0)));

  if (staffIds.length > 0) {
    const { data, error } = await supabase
      .from("staff_members")
      .select("id, full_name")
      .eq("business_id", businessId)
      .in("id", staffIds);
    if (error) {
      console.error("[pos-shift-reports] cashier name lookup by staff_member_id failed");
    } else {
      for (const row of (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>) {
        const id = asText(row.id);
        const fullName = asText(row.full_name);
        if (id && fullName) byStaffMemberId.set(id, fullName);
      }
    }
  }

  if (authUserIds.length > 0) {
    const { data, error } = await supabase
      .from("staff_members")
      .select("auth_user_id, full_name")
      .eq("business_id", businessId)
      .in("auth_user_id", authUserIds);
    if (error) {
      console.error("[pos-shift-reports] cashier name lookup by auth_user_id failed");
    } else {
      for (const row of (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>) {
        const authId = asText(row.auth_user_id);
        const fullName = asText(row.full_name);
        if (authId && fullName) byAuthUserId.set(authId, fullName);
      }
    }
  }

  return { byStaffMemberId, byAuthUserId };
}

export async function listClosedPosShifts(input: {
  businessId: string;
  status?: "closed" | "force_closed";
  registerId?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}): Promise<PosActionResult<ClosedShiftListResult>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");
  if (input.registerId !== undefined && !isUuid(input.registerId)) return posFail("invalid_input");
  if (input.status !== undefined && input.status !== "closed" && input.status !== "force_closed") return posFail("invalid_input");
  if (input.from !== undefined && !isIsoDate(input.from)) return posFail("invalid_input");
  if (input.to !== undefined && !isIsoDate(input.to)) return posFail("invalid_input");
  const cursor = input.cursor === undefined ? null : parseCursor(input.cursor);
  if (input.cursor !== undefined && !cursor) return posFail("invalid_input");
  const limit = clampLimit(input.limit, 1, 50, 25);

  const supabase = await createSupabaseServer();
  let query = supabase
    .from("pos_shifts")
    .select("id,business_id,register_id,branch_id,cashier_user_id,staff_member_id,status,currency,opening_float_minor::text,expected_cash_minor::text,counted_cash_minor::text,cash_difference_minor::text,difference_reason,opened_at,closed_at,pos_registers!inner(name,code)")
    .eq("business_id", input.businessId)
    .in("status", input.status ? [input.status] : ["closed", "force_closed"])
    .order("closed_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);

  if (input.registerId) query = query.eq("register_id", input.registerId);
  if (input.from) query = query.gte("closed_at", input.from);
  if (input.to) query = query.lte("closed_at", input.to);
  if (cursor) {
    // closedAt is validated by isSafeCursorTimestamp; quoting prevents filter injection.
    query = query.or(`closed_at.lt."${cursor.closedAt}",and(closed_at.eq."${cursor.closedAt}",id.lt.${cursor.id})`);
  }

  const { data, error } = await query;
  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("listClosedPosShifts", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const rawRows = (Array.isArray(data) ? data : []) as unknown as ShiftListRawRow[];
  const hasMore = rawRows.length > limit;
  const page = hasMore ? rawRows.slice(0, limit) : rawRows;

  const mapped: ShiftRowInternal[] = [];
  for (const row of page) {
    const m = mapListRawRow(row);
    if (!m) {
      console.error("[listClosedPosShifts] code=invalid_shape hint=none");
      return posFail("generic_error");
    }
    mapped.push(m);
  }

  const canManage = await canManageByBranch(supabase, input.businessId, mapped.map((r) => r.branchId));
  const manageableRows = mapped.filter((r) => canManage.get(r.branchId ?? "__null__") === true);
  const nameLookup = manageableRows.length > 0
    ? await loadCashierNames(supabase, input.businessId, manageableRows)
    : { byStaffMemberId: new Map<string, string>(), byAuthUserId: new Map<string, string>() };
  const rows: ClosedShiftListRow[] = mapped.map((r) => {
    const includeCash = canManage.get(r.branchId ?? "__null__") === true;
    const cashierName = resolveShiftCashierName({
      canManage: includeCash,
      staffMemberId: r.staffMemberId,
      cashierUserId: r.cashierUserId,
      lookup: nameLookup,
    });
    const viewRaw: ShiftReportRaw = { ...r, cashierName };
    return includeCash ? shiftRowView(viewRaw, true) : shiftRowView(viewRaw, false);
  });

  const last = mapped[mapped.length - 1];
  const nextCursor = hasMore && last ? makeCursor(last.closedAt, last.id) : null;
  return posOk({ rows, nextCursor });
}

export type ClosedShiftSaleRow = {
  id: string;
  receiptNumber: string;
  soldAt: string;
  total: string;
  status: string;
};

export type RefundMethodTotal = {
  method: string;
  count: number;
  totalMinor: string;
  total: string;
};

export type CashMovementRow = {
  id: string;
  type: "pay_in" | "pay_out";
  amount: string;
  reason: string;
  createdAt: string;
};

export type ClosedShiftDetail = {
  shift: ClosedShiftListRow;
  includeCash: boolean;
  canRefund: boolean;
  salesCount: number;
  grandTotal: string | null;
  paymentTotals: PaymentTotals | null;
  cashRefundsMinor: string | null;
  cashRefunds: string | null;
  cashPayInsMinor: string | null;
  cashPayIns: string | null;
  cashPayOutsMinor: string | null;
  cashPayOuts: string | null;
  refundTotals: RefundMethodTotal[] | null;
  cashMovements: CashMovementRow[];
  cashStatement: CashStatement | null;
  partial: boolean;
  sales: ClosedShiftSaleRow[];
  salesTruncated: boolean;
};

export async function getClosedPosShiftDetail(input: {
  businessId: string;
  shiftId: string;
}): Promise<PosActionResult<ClosedShiftDetail>> {
  if (!isUuid(input.businessId) || !isUuid(input.shiftId)) return posFail("invalid_input");
  const auth = await assertCanAccessBusinessStaffArea(input.businessId);
  if (!auth.ok) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase
    .from("pos_shifts")
    .select("id,business_id,register_id,branch_id,cashier_user_id,staff_member_id,status,currency,opening_float_minor::text,expected_cash_minor::text,counted_cash_minor::text,cash_difference_minor::text,difference_reason,opened_at,closed_at,pos_registers!inner(name,code)")
    .eq("business_id", input.businessId)
    .eq("id", input.shiftId)
    .in("status", ["closed", "force_closed"])
    .maybeSingle();

  if (error) {
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("getClosedPosShiftDetail", error);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }
  if (!data) return posFail("not_allowed");

  const raw = mapListRawRow(data as unknown as ShiftListRawRow);
  if (!raw) {
    console.error("[getClosedPosShiftDetail] code=invalid_shape hint=none");
    return posFail("generic_error");
  }

  const canManage = await canManageByBranch(supabase, input.businessId, [raw.branchId]);
  const includeCash = canManage.get(raw.branchId ?? "__null__") === true;
  const nameLookup = includeCash
    ? await loadCashierNames(supabase, input.businessId, [raw])
    : { byStaffMemberId: new Map<string, string>(), byAuthUserId: new Map<string, string>() };
  const cashierName = resolveShiftCashierName({
    canManage: includeCash,
    staffMemberId: raw.staffMemberId,
    cashierUserId: raw.cashierUserId,
    lookup: nameLookup,
  });
  const viewRaw: ShiftReportRaw = { ...raw, cashierName };
  const shift: ClosedShiftListRow = includeCash ? shiftRowView(viewRaw, true) : shiftRowView(viewRaw, false);

  // Sales list for this shift (RLS-scoped). Cap 100.
  const { data: saleRows, error: salesError } = await supabase
    .from("pos_sales")
    .select("id,receipt_number,sold_at,total_minor::text,status")
    .eq("business_id", input.businessId)
    .eq("shift_id", input.shiftId)
    .order("sold_at", { ascending: false })
    .limit(101);

  if (salesError) {
    const mapped = mapPosError(salesError);
    if (mapped.code === "pos_unknown") logPosError("getClosedPosShiftDetail.sales", salesError);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }

  const saleListRaw = (Array.isArray(saleRows) ? saleRows : []) as Array<Record<string, unknown>>;
  const salesTruncated = saleListRaw.length > 100;
  const salePage = salesTruncated ? saleListRaw.slice(0, 100) : saleListRaw;
  const sales: ClosedShiftSaleRow[] = [];
  for (const row of salePage) {
    const id = asText(row.id);
    const receiptNumber = asText(row.receipt_number);
    const soldAt = asText(row.sold_at);
    const totalMinor = asText(row.total_minor);
    const status = asText(row.status);
    if (!id || !receiptNumber || !soldAt || !totalMinor || !status) {
      console.error("[getClosedPosShiftDetail] code=invalid_sale_shape hint=none");
      return posFail("generic_error");
    }
    sales.push({
      id,
      receiptNumber,
      soldAt: formatReceiptDate(soldAt) ?? soldAt,
      total: formatMinorForDisplay(totalMinor, raw.currency) ?? `${totalMinor} ${raw.currency}`,
      status,
    });
  }

  // Sales count for report totals: completed + partially_refunded + refunded (voided excluded).
  const countedStatuses = ["completed", "partially_refunded", "refunded"] as const;
  const { count: salesCountRaw, error: countError } = await supabase
    .from("pos_sales")
    .select("id", { count: "exact", head: true })
    .eq("business_id", input.businessId)
    .eq("shift_id", input.shiftId)
    .in("status", [...countedStatuses]);
  if (countError) {
    const mapped = mapPosError(countError);
    if (mapped.code === "pos_unknown") logPosError("getClosedPosShiftDetail.count", countError);
    return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
  }
  const salesCount = typeof salesCountRaw === "number" ? salesCountRaw : 0;

  // Money breakdown only for managers.
  if (!includeCash) {
    // Non-manager: list own movements is allowed by RLS, but this screen is manager report.
    // Still return movements if RLS allows (cashier sees own).
    const movementRowsOut: CashMovementRow[] = [];
    const { data: mvRows } = await supabase
      .from("pos_cash_movements")
      .select("id,type,amount_minor::text,reason,created_at")
      .eq("business_id", input.businessId)
      .eq("shift_id", input.shiftId)
      .order("created_at", { ascending: false })
      .limit(200);
    for (const row of (Array.isArray(mvRows) ? mvRows : []) as Array<Record<string, unknown>>) {
      const id = asText(row.id); const type = row.type === "pay_in" || row.type === "pay_out" ? row.type : null;
      const amountMinor = asText(row.amount_minor); const reason = asText(row.reason); const createdAt = asText(row.created_at);
      if (id && type && amountMinor && reason && createdAt) {
        movementRowsOut.push({ id, type, amount: formatMinorForDisplay(amountMinor, raw.currency) ?? `${amountMinor} ${raw.currency}`, reason, createdAt: formatReceiptDate(createdAt) ?? createdAt });
      }
    }
    return posOk({
      shift,
      includeCash: false,
      canRefund: false,
      salesCount,
      grandTotal: null,
      paymentTotals: null,
      cashRefundsMinor: null,
      cashRefunds: null,
      cashPayInsMinor: null,
      cashPayIns: null,
      cashPayOutsMinor: null,
      cashPayOuts: null,
      refundTotals: null,
      cashMovements: movementRowsOut,
      cashStatement: null,
      partial: false,
      sales,
      salesTruncated,
    });
  }

  // Collect sale ids for counted statuses (paged) then payments. Hard cap 2000 rows.
  const countedSaleIds: string[] = [];
  let from = 0;
  const pageSize = 500;
  let partial = false;
  while (countedSaleIds.length < 2000) {
    const { data: idRows, error: idError } = await supabase
      .from("pos_sales")
      .select("id")
      .eq("business_id", input.businessId)
      .eq("shift_id", input.shiftId)
      .in("status", [...countedStatuses])
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (idError) {
      const mapped = mapPosError(idError);
      if (mapped.code === "pos_unknown") logPosError("getClosedPosShiftDetail.saleIds", idError);
      return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
    }
    const batch = (Array.isArray(idRows) ? idRows : []) as Array<Record<string, unknown>>;
    for (const r of batch) {
      const id = asText(r.id);
      if (!id) {
        console.error("[getClosedPosShiftDetail] code=invalid_sale_id hint=none");
        return posFail("generic_error");
      }
      countedSaleIds.push(id);
      if (countedSaleIds.length >= 2000) break;
    }
    if (batch.length < pageSize) break;
    from += pageSize;
    if (countedSaleIds.length >= 2000) {
      partial = true;
      break;
    }
  }
  // detect cap hit when exactly 2000 and there may be more
  if (!partial && countedSaleIds.length === 2000) {
    const { data: extra, error: extraError } = await supabase
      .from("pos_sales")
      .select("id")
      .eq("business_id", input.businessId)
      .eq("shift_id", input.shiftId)
      .in("status", [...countedStatuses])
      .order("id", { ascending: true })
      .range(2000, 2000);
    if (!extraError && Array.isArray(extra) && extra.length > 0) partial = true;
  }

  const payments: { method: string; amountMinor: string }[] = [];
  for (let i = 0; i < countedSaleIds.length; i += 200) {
    const chunk = countedSaleIds.slice(i, i + 200);
    const { data: payRows, error: payError } = await supabase
      .from("pos_sale_payments")
      .select("method,amount_minor::text")
      .eq("business_id", input.businessId)
      .in("sale_id", chunk)
      .eq("status", "captured");
    if (payError) {
      const mapped = mapPosError(payError);
      if (mapped.code === "pos_unknown") logPosError("getClosedPosShiftDetail.payments", payError);
      return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
    }
    for (const row of (Array.isArray(payRows) ? payRows : []) as Array<Record<string, unknown>>) {
      const method = asText(row.method);
      const amountMinor = asText(row.amount_minor);
      if (!method || !amountMinor) {
        console.error("[getClosedPosShiftDetail] code=invalid_payment_shape hint=none");
        return posFail("generic_error");
      }
      payments.push({ method, amountMinor });
    }
  }

  const totals = sumPaymentsByMethod(payments, raw.currency);
  let cashSalesMinor = "0";
  for (const m of totals.byMethod) {
    if (m.method === "cash") {
      cashSalesMinor = m.totalMinor;
      break;
    }
  }

  // Refunds paid from this shift by method (includes refunds of older sales). Separate from sales totals.
  let cashRefundsMinor = "0";
  const refundTotals: RefundMethodTotal[] = [];
  const { data: refundRows, error: refundError } = await supabase
    .from("pos_refunds")
    .select("method,amount_minor::text")
    .eq("business_id", input.businessId)
    .eq("shift_id", input.shiftId);
  if (refundError) {
    // Pre-migration-322 environments may not have pos_refunds; treat as zero refunds.
    if ((refundError as { code?: string }).code !== "42P01") {
      const mapped = mapPosError(refundError);
      if (mapped.code === "pos_unknown") logPosError("getClosedPosShiftDetail.refunds", refundError);
      return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
    }
  } else {
    const byMethod = new Map<string, { count: number; total: bigint }>();
    for (const row of (Array.isArray(refundRows) ? refundRows : []) as Array<Record<string, unknown>>) {
      const method = asText(row.method);
      const amountMinor = asText(row.amount_minor);
      if (!method || !amountMinor || !/^\d+$/.test(amountMinor)) {
        console.error("[getClosedPosShiftDetail] code=invalid_refund_shape hint=none");
        return posFail("generic_error");
      }
      const prev = byMethod.get(method);
      const amt = BigInt(amountMinor);
      if (prev) { prev.count += 1; prev.total += amt; } else { byMethod.set(method, { count: 1, total: amt }); }
      if (method === "cash") cashRefundsMinor = (BigInt(cashRefundsMinor) + amt).toString();
    }
    const methods = Array.from(byMethod.keys()).sort((a, b) => {
      if (a === "cash" && b !== "cash") return -1;
      if (b === "cash" && a !== "cash") return 1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    for (const method of methods) {
      const entry = byMethod.get(method)!;
      const totalMinor = entry.total.toString();
      refundTotals.push({ method, count: entry.count, totalMinor, total: formatMinorForDisplay(totalMinor, raw.currency) ?? `${totalMinor} ${raw.currency}` });
    }
  }

  // Cash movements (pay ins / pay outs) for this shift.
  let cashPayInsMinor = "0";
  let cashPayOutsMinor = "0";
  const { data: movementRows, error: movementError } = await supabase
    .from("pos_cash_movements")
    .select("type,amount_minor::text")
    .eq("business_id", input.businessId)
    .eq("shift_id", input.shiftId);
  if (movementError) {
    // Pre-migration-323 environments may not have pos_cash_movements; treat as zero.
    if ((movementError as { code?: string }).code !== "42P01") {
      const mapped = mapPosError(movementError);
      if (mapped.code === "pos_unknown") logPosError("getClosedPosShiftDetail.movements", movementError);
      return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
    }
  } else {
    let ins = BigInt(0);
    let outs = BigInt(0);
    for (const row of (Array.isArray(movementRows) ? movementRows : []) as Array<Record<string, unknown>>) {
      const type = asText(row.type);
      const amountMinor = asText(row.amount_minor);
      if ((type !== "pay_in" && type !== "pay_out") || !amountMinor || !/^\d+$/.test(amountMinor)) {
        console.error("[getClosedPosShiftDetail] code=invalid_movement_shape hint=none");
        return posFail("generic_error");
      }
      if (type === "pay_in") ins += BigInt(amountMinor); else outs += BigInt(amountMinor);
    }
    cashPayInsMinor = ins.toString();
    cashPayOutsMinor = outs.toString();
  }

  const statement = raw.expectedCashMinor !== null
    ? cashStatement({
        openingFloatMinor: raw.openingFloatMinor,
        cashSalesMinor,
        cashRefundsMinor,
        cashPayInsMinor,
        cashPayOutsMinor,
        expectedCashMinor: raw.expectedCashMinor,
        countedCashMinor: raw.countedCashMinor,
      }, raw.currency)
    : null;

  const cashMovements: CashMovementRow[] = [];
  {
    const { data: mvRows, error: mvErr } = await supabase
      .from("pos_cash_movements")
      .select("id,type,amount_minor::text,reason,created_at")
      .eq("business_id", input.businessId)
      .eq("shift_id", input.shiftId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (mvErr) {
      if ((mvErr as { code?: string }).code !== "42P01") {
        const mapped = mapPosError(mvErr);
        if (mapped.code === "pos_unknown") logPosError("getClosedPosShiftDetail.movements.list", mvErr);
        return { success: false, error: mapped.code, code: mapped.code, messageKey: mapped.messageKey, stockShort: mapped.stockShort };
      }
    } else {
      for (const row of (Array.isArray(mvRows) ? mvRows : []) as Array<Record<string, unknown>>) {
        const id = asText(row.id);
        const type = row.type === "pay_in" || row.type === "pay_out" ? row.type : null;
        const amountMinor = asText(row.amount_minor);
        const reason = asText(row.reason);
        const createdAt = asText(row.created_at);
        if (!id || !type || !amountMinor || !reason || !createdAt) {
          console.error("[getClosedPosShiftDetail] code=invalid_movement_shape hint=none");
          return posFail("generic_error");
        }
        cashMovements.push({ id, type, amount: formatMinorForDisplay(amountMinor, raw.currency) ?? `${amountMinor} ${raw.currency}`, reason, createdAt: formatReceiptDate(createdAt) ?? createdAt });
      }
    }
  }

  // If partial (cap hit), do not present totals as exact.
  return posOk({
    shift,
    includeCash: true,
    canRefund: true,
    salesCount,
    grandTotal: partial ? null : totals.grandTotal,
    paymentTotals: partial ? null : totals,
    cashRefundsMinor: partial ? null : cashRefundsMinor,
    cashRefunds: partial ? null : (formatMinorForDisplay(cashRefundsMinor, raw.currency) ?? `${cashRefundsMinor} ${raw.currency}`),
    cashPayInsMinor: partial ? null : cashPayInsMinor,
    cashPayIns: partial ? null : (formatMinorForDisplay(cashPayInsMinor, raw.currency) ?? `${cashPayInsMinor} ${raw.currency}`),
    cashPayOutsMinor: partial ? null : cashPayOutsMinor,
    cashPayOuts: partial ? null : (formatMinorForDisplay(cashPayOutsMinor, raw.currency) ?? `${cashPayOutsMinor} ${raw.currency}`),
    refundTotals: partial ? null : refundTotals,
    cashMovements,
    cashStatement: partial ? null : statement,
    partial,
    sales,
    salesTruncated,
  });
}
