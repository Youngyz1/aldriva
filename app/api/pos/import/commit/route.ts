import { createSupabaseServer } from "@/lib/supabase-server";
import { jsonError, jsonOk, parseJsonBody, requirePosImportAuth, rpcErrorResponse } from "@/lib/pos/import-route";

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

    const out = (data ?? {}) as Record<string, unknown>;
    const complete = Boolean(out.complete);

    let warningRowsCount = 0;
    let warningRows: Array<{ row_number: number; warnings: string[]; draft_incomplete_fields: string[] }> = [];
    if (complete) {
      const pageSize = 1000;
      for (let from = 0; from < 25000; from += pageSize) {
        const to = from + pageSize - 1;
        const { data: rows, error: rowsErr } = await supabase
          .from("pos_import_rows")
          .select("row_number, result")
          .eq("batch_id", batchId)
          .order("row_number", { ascending: true })
          .range(from, to);
        if (rowsErr) {
          // best effort: return what we have
          break;
        }
        const pageRows = rows ?? [];
        for (const row of pageRows) {
          const result = (row as { result?: unknown }).result;
          const rObj = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
          const warnings = Array.isArray(rObj.warnings) ? rObj.warnings.filter((w): w is string => typeof w === "string") : [];
          const draftFields = Array.isArray(rObj.draft_incomplete_fields)
            ? rObj.draft_incomplete_fields.filter((w): w is string => typeof w === "string")
            : [];
          if (warnings.length > 0 || draftFields.length > 0) {
            warningRowsCount += 1;
            if (warningRows.length < 50) {
              warningRows.push({
                row_number: Number((row as { row_number?: number }).row_number ?? 0),
                warnings,
                draft_incomplete_fields: draftFields,
              });
            }
          }
        }
        if (pageRows.length < pageSize) break;
      }
    }

    return jsonOk({
      ok: true,
      complete,
      processed: Number(out.processed ?? 0),
      counts: out.counts ?? out,
      raw: out,
      warningRowsCount,
      warningRows,
    });
  } catch {
    return jsonError(500, "internal_error", "Import request failed.");
  }
}
