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

    const { data, error } = await supabase.rpc("pos_import_cancel_batch", { p_batch_id: batchId });
    if (error) return rpcErrorResponse(error);
    return jsonOk({ ok: true, result: data });
  } catch {
    return jsonError(500, "internal_error", "Import request failed.");
  }
}
