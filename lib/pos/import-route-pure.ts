import { createHash } from "node:crypto";
import { mapPosImportError } from "./import-errors.ts";

export const POS_IMPORT_MAX_BYTES = 2 * 1024 * 1024;

export function jsonOk(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export function jsonError(status: number, code: string, message: string, extra?: Record<string, unknown>): Response {
  return Response.json({ error: message, code, ...extra }, { status });
}

export async function readCsvBody(request: Request): Promise<
  | { ok: true; bytes: Buffer; sha256: string; sizeBytes: number }
  | { ok: false; response: Response }
> {
  let bodyBuffer: ArrayBuffer;
  try {
    bodyBuffer = await request.arrayBuffer();
  } catch {
    return { ok: false, response: jsonError(400, "bad_request", "Failed to read request body.") };
  }
  if (bodyBuffer.byteLength > POS_IMPORT_MAX_BYTES) {
    return {
      ok: false,
      response: jsonError(413, "file_too_large", "The CSV file must be 2 MB or smaller.", {
        maxBytes: POS_IMPORT_MAX_BYTES,
      }),
    };
  }
  if (bodyBuffer.byteLength < 1) {
    return { ok: false, response: jsonError(400, "empty_file", "Choose a CSV file to continue.") };
  }
  const bytes = Buffer.from(bodyBuffer);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { ok: true, bytes, sha256, sizeBytes: bytes.byteLength };
}

export function rpcErrorResponse(error: unknown): Response {
  const mapped = mapPosImportError(error);
  const status =
    mapped.code === "pos_forbidden" ? 403
      : mapped.code === "pos_settings_missing" ? 409
        : mapped.code === "pos_import_file_already_committed" ? 409
          : 400;
  // Never leak SQL text.
  return jsonError(status, mapped.code, "Import request failed.", { messageKey: mapped.messageKey });
}

export async function parseJsonBody<T>(request: Request): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  try {
    const data = (await request.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, response: jsonError(400, "bad_request", "Invalid JSON body.") };
  }
}
