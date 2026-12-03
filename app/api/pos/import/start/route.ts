import { createSupabaseServer } from "@/lib/supabase-server";
import { ensureDefaultLocation } from "@/lib/actions/inventory";
import { parseCsv, chunkRowsForStaging } from "@/lib/pos/csv-import";
import type { PosImportNormalizedKey } from "@/lib/pos/csv-import";
import { deleteImportFile, putImportFile } from "@/lib/pos/import-storage";
import { jsonError, jsonOk, POS_IMPORT_MAX_BYTES, requirePosImportAuth, getPosSettingsOrError, rpcErrorResponse } from "@/lib/pos/import-route";

export const maxDuration = 60;

type Mapping = Partial<Record<PosImportNormalizedKey, string>>;

function parseMapping(value: FormDataEntryValue | null): Mapping | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Mapping;
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const form = await request.formData();
    const businessId = String(form.get("businessId") ?? "").trim();
    if (!businessId) return jsonError(400, "bad_request", "Missing businessId.");
    const auth = await requirePosImportAuth(businessId);
    if (!auth.ok) return auth.response;

    const file = form.get("file");
    if (!(file instanceof File)) return jsonError(400, "bad_request", "Choose a CSV file to continue.");
    if (file.size > POS_IMPORT_MAX_BYTES) {
      return jsonError(413, "file_too_large", "The CSV file must be 2 MB or smaller.", { maxBytes: POS_IMPORT_MAX_BYTES });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.byteLength < 1) return jsonError(400, "empty_file", "Choose a CSV file to continue.");

    const mapping = parseMapping(form.get("mapping"));
    if (!mapping) return jsonError(400, "bad_mapping", "Missing or invalid column mapping.");

    const filenameRaw = form.get("filename");
    const sourceFilename = (typeof filenameRaw === "string" && filenameRaw.trim() ? filenameRaw.trim() : file.name || "import.csv").slice(0, 255);

    const settingsRes = await getPosSettingsOrError(businessId);
    if (!settingsRes.ok) return settingsRes.response;
    const currency = settingsRes.settings.currency;

    const ensureLoc = await ensureDefaultLocation(businessId);
    if (!ensureLoc.success) {
      return jsonError(403, "pos_forbidden", "Could not prepare the import location.");
    }
    const locationId = ensureLoc.data.location_id;

    const parsed = parseCsv(bytes, { headerMapping: mapping, currency });
    if (parsed.refused) {
      return jsonOk({ refused: true, refusal: parsed.refusal, errors: parsed.errors });
    }
    if (parsed.rows.some((r) => (r.status as string) === "pending")) {
      return jsonError(409, "pos_import_pending_rows", "Some rows are still pending. Finish staging before continuing.", {
        messageKey: "pos_import_pending_rows",
      });
    }

    const { createHash } = await import("node:crypto");
    const fileSha256 = createHash("sha256").update(bytes).digest("hex");
    const fileSizeBytes = bytes.byteLength;

    const supabase = await createSupabaseServer();
    const { data: batchData, error: batchError } = await supabase.rpc("pos_import_create_batch", {
      p_business_id: businessId,
      p_branch_id: null,
      p_location_id: locationId,
      p_source_filename: sourceFilename,
      p_file_sha256: fileSha256,
      p_file_size_bytes: fileSizeBytes,
      p_options: { headerMapping: mapping },
    });
    if (batchError) return rpcErrorResponse(batchError);

    const batch = batchData as {
      batch_id: string | null;
      storage_path?: string;
      existing_committed?: boolean;
      existing_committed_at?: string | null;
      existing_committed_batch_id?: string | null;
      reimport?: boolean;
    };

    if (batch.existing_committed && !batch.batch_id) {
      return jsonOk({
        refused: false,
        existing_committed: true,
        existing_committed_at: batch.existing_committed_at ?? null,
        existing_committed_batch_id: batch.existing_committed_batch_id ?? null,
        batchId: null,
      });
    }
    // Defensive: we never request allow_reimport. If DB returns a reimport batch, cancel it and stop.
    if (batch.existing_committed && batch.batch_id) {
      try { await supabase.rpc("pos_import_cancel_batch", { p_batch_id: batch.batch_id }); } catch {}
      try { await deleteImportFile(String(batch.storage_path ?? "")); } catch {}
      return jsonError(409, "pos_import_file_already_committed", "This file has already been committed for this business.", {
        messageKey: "pos_import_file_already_committed",
        existing_committed_at: batch.existing_committed_at ?? null,
      });
    }

    if (!batch.batch_id || !batch.storage_path) {
      return jsonError(500, "bad_batch", "Import batch could not be created.");
    }

    try {
      await putImportFile(batch.storage_path, bytes);
    } catch {
      try { await supabase.rpc("pos_import_cancel_batch", { p_batch_id: batch.batch_id }); } catch {}
      try { await deleteImportFile(batch.storage_path); } catch {}
      return jsonError(500, "storage_write_failed", "Could not store the import file.");
    }

    const chunks = chunkRowsForStaging(parsed.rows, parsed.errors);
    const errorsBySeverity = parsed.errors.reduce(
      (acc, e) => {
        if (e.severity === "error") acc.errors += 1;
        else acc.warnings += 1;
        return acc;
      },
      { errors: 0, warnings: 0 }
    );

    return jsonOk({
      refused: false,
      batchId: batch.batch_id,
      storagePath: batch.storage_path,
      rowCount: parsed.rows.length,
      errorsSummary: errorsBySeverity,
      chunks: chunks.map((c, index) => ({ index, rows: c.rows.length, errors: c.errors.length })),
      existing_committed: Boolean(batch.existing_committed),
      existing_committed_at: batch.existing_committed_at ?? null,
      reimport: Boolean(batch.reimport),
    });
  } catch {
    return jsonError(500, "internal_error", "Import request failed.");
  }
}
