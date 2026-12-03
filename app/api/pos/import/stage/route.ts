import { createSupabaseServer } from "@/lib/supabase-server";
import { parseCsv, chunkRowsForStaging } from "@/lib/pos/csv-import";
import type { PosImportNormalizedKey } from "@/lib/pos/csv-import";
import { getImportFile } from "@/lib/pos/import-storage";
import { jsonError, jsonOk, parseJsonBody, requirePosImportAuth, rpcErrorResponse } from "@/lib/pos/import-route";

export const maxDuration = 60;

type Body = { batchId?: string; chunkIndex?: number };

export async function POST(request: Request): Promise<Response> {
  try {
    const bodyRes = await parseJsonBody<Body>(request);
    if (!bodyRes.ok) return bodyRes.response;
    const batchId = String(bodyRes.data.batchId ?? "").trim();
    const chunkIndex = Number(bodyRes.data.chunkIndex);
    if (!batchId) return jsonError(400, "bad_request", "Missing batchId.");
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) return jsonError(400, "bad_request", "Invalid chunkIndex.");

    const supabase = await createSupabaseServer();
    const { data: batch, error: batchErr } = await supabase
      .from("pos_import_batches")
      .select("id, business_id, storage_path, currency, options, status, row_count")
      .eq("id", batchId)
      .maybeSingle();
    if (batchErr || !batch) return jsonError(404, "not_found", "Import batch not found.");

    const auth = await requirePosImportAuth(String(batch.business_id));
    if (!auth.ok) return auth.response;

    const options = (batch.options ?? {}) as { headerMapping?: Partial<Record<PosImportNormalizedKey, string>> };
    const mapping = options.headerMapping;
    if (!mapping || typeof mapping !== "object") {
      return jsonError(400, "bad_mapping", "Import batch is missing column mapping.");
    }
    if (!batch.storage_path) return jsonError(400, "missing_storage", "Import file is missing.");

    const bytes = await getImportFile(String(batch.storage_path));
    const parsed = parseCsv(bytes, { headerMapping: mapping, currency: String(batch.currency) });
    if (parsed.refused) {
      return jsonOk({ refused: true, refusal: parsed.refusal, errors: parsed.errors });
    }
    if (parsed.rows.some((r) => (r.status as string) === "pending")) {
      return jsonError(409, "pos_import_pending_rows", "Some rows are still pending. Finish staging before continuing.", {
        messageKey: "pos_import_pending_rows",
      });
    }

    const chunks = chunkRowsForStaging(parsed.rows, parsed.errors);
    if (chunkIndex >= chunks.length) {
      return jsonOk({ complete: true, chunkIndex, totalChunks: chunks.length, rowCount: parsed.rows.length, stagedRowCount: batch.row_count ?? 0 });
    }
    const chunk = chunks[chunkIndex];
    const rowNumbers = chunk.rows.map((r) => r.row_number);

    // Idempotency: 289 has UNIQUE(batch_id,row_number) and stage_rows does plain INSERT,
    // so sending the same chunk twice would raise a unique violation. If all rows in this
    // chunk already exist, treat as already staged.
    if (rowNumbers.length > 0) {
      const { data: existingRows, error: existingErr } = await supabase
        .from("pos_import_rows")
        .select("row_number")
        .eq("batch_id", batchId)
        .in("row_number", rowNumbers);
      if (existingErr) return rpcErrorResponse(existingErr);
      const existingSet = new Set((existingRows ?? []).map((r) => Number(r.row_number)));
      if (existingSet.size === rowNumbers.length) {
        return jsonOk({
          ok: true,
          alreadyStaged: true,
          chunkIndex,
          totalChunks: chunks.length,
          rowsAdded: 0,
          errorsAdded: 0,
          rowCount: batch.row_count ?? parsed.rows.length,
        });
      }
      if (existingSet.size > 0) {
        return jsonError(409, "pos_import_bad_status", "This chunk was partially staged. Cancel and restart the import.", {
          messageKey: "pos_import_bad_status",
        });
      }
    }

    const { data, error } = await supabase.rpc("pos_import_stage_rows", {
      p_batch_id: batchId,
      p_rows: chunk.rows,
      p_errors: chunk.errors,
    });
    if (error) {
      const pgCode = (error as { code?: string }).code;
      if (pgCode === "23505") {
        // Unique (batch_id,row_number): same chunk sent twice. Treat as already staged.
        return jsonOk({
          ok: true,
          alreadyStaged: true,
          chunkIndex,
          totalChunks: chunks.length,
          rowsAdded: 0,
          errorsAdded: 0,
          rowCount: batch.row_count ?? parsed.rows.length,
        });
      }
      return rpcErrorResponse(error);
    }

    const out = (data ?? {}) as { rows_added?: number; errors_added?: number; row_count?: number };
    return jsonOk({
      ok: true,
      alreadyStaged: false,
      chunkIndex,
      totalChunks: chunks.length,
      rowsAdded: out.rows_added ?? 0,
      errorsAdded: out.errors_added ?? 0,
      rowCount: out.row_count ?? 0,
    });
  } catch {
    return jsonError(500, "internal_error", "Import request failed.");
  }
}
