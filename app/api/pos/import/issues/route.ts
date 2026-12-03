import { createSupabaseServer } from "@/lib/supabase-server";
import { jsonError, jsonOk, parseJsonBody, requirePosImportAuth, rpcErrorResponse } from "@/lib/pos/import-route";

export const maxDuration = 60;
const PAGE_SIZE = 1000;
const MAX_ISSUES = 25000;

type Body = { batchId?: string };

export async function POST(request: Request): Promise<Response> {
  try {
    const bodyRes = await parseJsonBody<Body>(request);
    if (!bodyRes.ok) return bodyRes.response;
    const batchId = String(bodyRes.data.batchId ?? "").trim();
    if (!batchId) return jsonError(400, "bad_request", "Missing batchId.");

    const supabase = await createSupabaseServer();
    const { data: batch, error: batchErr } = await supabase
      .from("pos_import_batches")
      .select("id, business_id")
      .eq("id", batchId)
      .maybeSingle();
    if (batchErr || !batch) return jsonError(404, "not_found", "Import batch not found.");

    const auth = await requirePosImportAuth(String(batch.business_id));
    if (!auth.ok) return auth.response;

    const issues: Array<{ row_number: number; severity: string; field: string | null; code: string; message: string }> = [];
    for (let from = 0; from < MAX_ISSUES; from += PAGE_SIZE) {
      const to = Math.min(from + PAGE_SIZE - 1, MAX_ISSUES - 1);
      const { data, error } = await supabase
        .from("pos_import_row_errors")
        .select("row_number, severity, field, code, message")
        .eq("batch_id", batchId)
        .order("row_number", { ascending: true })
        .order("severity", { ascending: true })
        .range(from, to);
      if (error) return rpcErrorResponse(error);
      const page = (data ?? []) as typeof issues;
      issues.push(...page);
      if (page.length < PAGE_SIZE) break;
    }

    return jsonOk({ ok: true, batchId, issues, truncated: issues.length >= MAX_ISSUES });
  } catch {
    return jsonError(500, "internal_error", "Import request failed.");
  }
}
