import { createSupabaseServer } from "@/lib/supabase-server";
import { jsonError, jsonOk, parseJsonBody, requirePosImportAuth, rpcErrorResponse } from "@/lib/pos/import-route";

export const maxDuration = 60;
const PREVIEW_ISSUES_LIMIT = 100;
const STATUS_KEYS = ["pending", "valid", "warning", "draft_incomplete", "error"] as const;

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
      .select("id, business_id, status, row_count")
      .eq("id", batchId)
      .maybeSingle();
    if (batchErr || !batch) return jsonError(404, "not_found", "Import batch not found.");

    const auth = await requirePosImportAuth(String(batch.business_id));
    if (!auth.ok) return auth.response;

    const { count: pendingCount, error: pendingErr } = await supabase
      .from("pos_import_rows")
      .select("id", { count: "exact", head: true })
      .eq("batch_id", batchId)
      .eq("status", "pending");
    if (pendingErr) return rpcErrorResponse(pendingErr);
    if ((pendingCount ?? 0) > 0) {
      return jsonError(409, "pos_import_pending_rows", "Some rows are still pending. Finish staging before continuing.", {
        messageKey: "pos_import_pending_rows",
      });
    }

    const { error: valErr } = await supabase.rpc("pos_import_set_status", {
      p_batch_id: batchId,
      p_status: "validated",
      p_summary: {},
    });
    if (valErr) return rpcErrorResponse(valErr);

    const { error: prevErr } = await supabase.rpc("pos_import_set_status", {
      p_batch_id: batchId,
      p_status: "previewed",
      p_summary: {},
    });
    if (prevErr) return rpcErrorResponse(prevErr);

    const countsByStatus: Record<string, number> = {};
    for (const status of STATUS_KEYS) {
      const { count, error } = await supabase
        .from("pos_import_rows")
        .select("id", { count: "exact", head: true })
        .eq("batch_id", batchId)
        .eq("status", status);
      if (error) return rpcErrorResponse(error);
      countsByStatus[status] = count ?? 0;
    }

    const { data: issues, error: issuesErr } = await supabase
      .from("pos_import_row_errors")
      .select("row_number, severity, field, code, message")
      .eq("batch_id", batchId)
      .order("row_number", { ascending: true })
      .order("severity", { ascending: true })
      .limit(PREVIEW_ISSUES_LIMIT);
    if (issuesErr) return rpcErrorResponse(issuesErr);

    const { count: issuesTotal, error: issuesTotalErr } = await supabase
      .from("pos_import_row_errors")
      .select("id", { count: "exact", head: true })
      .eq("batch_id", batchId);
    if (issuesTotalErr) return rpcErrorResponse(issuesTotalErr);

    return jsonOk({
      ok: true,
      batchId,
      countsByStatus,
      issues: issues ?? [],
      issuesTotal: issuesTotal ?? 0,
      issuesLimit: PREVIEW_ISSUES_LIMIT,
    });
  } catch {
    return jsonError(500, "internal_error", "Import request failed.");
  }
}
