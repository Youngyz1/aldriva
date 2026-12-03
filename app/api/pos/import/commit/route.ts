import { createSupabaseServer } from "@/lib/supabase-server";
import { jsonError, jsonOk, parseJsonBody, requirePosImportAuth, rpcErrorResponse } from "@/lib/pos/import-route";
import { groupCommitWarningErrorRows, normalizeCommitChunkResult } from "@/lib/pos/import-route-pure";
export const maxDuration = 60;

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

    const { data, error } = await supabase.rpc("pos_import_commit_chunk", {
      p_batch_id: batchId,
      p_limit: 200,
    });
    if (error) return rpcErrorResponse(error);

    const norm = normalizeCommitChunkResult(data);
    const complete = norm.complete;

    let warningRowsCount = 0;
    let warningRows: Array<{ row_number: number; warnings: string[]; draft_incomplete_fields: string[] }> = [];
    if (complete) {
      const allErrRows: Array<{ row_number: number; field: string | null; code: string; message: string }> = [];
      const pageSize = 1000;
      for (let from = 0; from < 25000; from += pageSize) {
        const to = from + pageSize - 1;
        const { data: errRows, error: errReadErr } = await supabase
          .from("pos_import_row_errors")
          .select("row_number, field, code, message")
          .eq("batch_id", batchId)
          .eq("severity", "warning")
          .order("row_number", { ascending: true })
          .range(from, to);
        if (errReadErr) break;
        const page = (errRows ?? []) as Array<{ row_number: number; field: string | null; code: string; message: string }>;
        allErrRows.push(...page);
        if (page.length < pageSize) break;
      }
      const grouped = groupCommitWarningErrorRows(allErrRows);
      warningRowsCount = grouped.length;
      warningRows = grouped.slice(0, 50);
    }

    return jsonOk({
      ok: true,
      complete,
      processed: norm.processed,
      counts: norm.counts,
      raw: norm.raw,
      warningRowsCount,
      warningRows,
    });
  } catch {
    return jsonError(500, "internal_error", "Import request failed.");
  }
}
