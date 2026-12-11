"use server";

import { createSupabaseServer } from "@/lib/supabase-server";
import { isUuid } from "@/lib/pos/input";
import { isMissingFunctionError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";
import { parseReportOptions, type ReportOptions } from "@/lib/pos/sales-report";

/**
 * Filter options for the POS sales report: business timezone, configured
 * currency, and the branches, registers and cashiers the caller may report on.
 *
 * Everything comes from the migration 324 context function through the caller's
 * own session client. The function checks auth.uid() and the report permission,
 * so this action never decides access itself and never reads another client.
 */
export async function getPosSalesReportOptions(
  businessId: string,
): Promise<PosActionResult<ReportOptions>> {
  if (!isUuid(businessId)) return posFail("invalid_input");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc(
    "pos_get_pos_sales_report_context",
    { p_business_id: businessId },
  );

  if (error) {
    if (isMissingFunctionError(error)) return posFail("pos_reports_migration_missing");
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") {
      console.error("[getPosSalesReportOptions] code=context_failed hint=none");
    }
    return {
      success: false,
      error: mapped.code,
      code: mapped.code,
      messageKey: mapped.messageKey,
      stockShort: mapped.stockShort,
    };
  }

  const options = parseReportOptions(data);
  if (!options) {
    console.error("[getPosSalesReportOptions] code=invalid_context_shape hint=none");
    return posFail("generic_error");
  }

  return posOk(options);
}
