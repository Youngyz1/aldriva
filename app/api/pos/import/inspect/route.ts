import { inspectCsvHeaders, suggestMapping } from "@/lib/pos/csv-import";
import { jsonError, jsonOk, POS_IMPORT_MAX_BYTES, requirePosImportAuth } from "@/lib/pos/import-route";

export const maxDuration = 60;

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
    const { createHash } = await import("node:crypto");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const inspected = inspectCsvHeaders(bytes);
    if (inspected.refused) {
      return jsonOk({ refused: true, refusal: inspected.refusal, errors: inspected.errors });
    }
    return jsonOk({
      refused: false,
      headers: inspected.headers,
      suggestedMapping: suggestMapping(inspected.headers),
      sha256,
      sizeBytes: bytes.byteLength,
    });
  } catch {
    return jsonError(500, "internal_error", "Import request failed.");
  }
}
