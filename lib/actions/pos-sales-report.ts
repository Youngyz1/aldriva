"use server";

import { createSupabaseServer } from "@/lib/supabase-server";
import { isMissingFunctionError, logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { isUuid } from "@/lib/pos/input";
import {
  parseSalesReportPayload,
  resolveReportRange,
  type PosSalesReportPayload,
} from "@/lib/pos/sales-report";

export type GetPosSalesReportInput = {
  businessId: string;
  startDate?: string;
  endDate?: string;
  timezone?: string;
  branchId?: string;
  registerId?: string;
  cashierUserId?: string;
};

function optionalUuid(value: string | undefined): string | null | undefined {
  if (value === undefined || value === "") return null;
  return isUuid(value) ? value : undefined;
}

/**
 * POS sales report. Reads use only the caller's session client, so the
 * database function sees auth.uid() and enforces branch permissions itself.
 * No service-role client is created anywhere in this flow.
 */
export async function getPosSalesReport(
  input: GetPosSalesReportInput,
): Promise<PosActionResult<PosSalesReportPayload>> {
  if (!isUuid(input.businessId)) return posFail("invalid_input");

  const branchId = optionalUuid(input.branchId);
  const registerId = optionalUuid(input.registerId);
  const cashierUserId = optionalUuid(input.cashierUserId);
  if (branchId === undefined || registerId === undefined || cashierUserId === undefined) {
    return posFail("invalid_input");
  }

  const range = resolveReportRange({
    startDate: input.startDate ?? null,
    endDate: input.endDate ?? null,
    timezone: input.timezone ?? null,
  });
  if (!range.ok) return posFail("pos_bad_input");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("pos_get_pos_sales_report", {
    p_business_id: input.businessId,
    p_start_date: range.value.startDate,
    p_end_date: range.value.endDate,
    p_timezone: range.value.timezone,
    p_branch_id: branchId,
    p_register_id: registerId,
    p_cashier_user_id: cashierUserId,
  });

  if (error) {
    if (isMissingFunctionError(error)) return posFail("pos_reports_migration_missing");
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") logPosError("getPosSalesReport", error);
    return {
      success: false,
      error: mapped.code,
      code: mapped.code,
      messageKey: mapped.messageKey,
      stockShort: mapped.stockShort,
    };
  }

  const report = parseSalesReportPayload(data);
  if (!report) {
    console.error("[getPosSalesReport] code=invalid_shape hint=none");
    return posFail("generic_error");
  }

  return posOk(report);
}
