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

export type PosImportCommitChunkOut = {
  complete: boolean;
  processed: number;
  counts: Record<string, unknown>;
  raw: Record<string, unknown>;
};

export function normalizeCommitChunkResult(out: unknown): PosImportCommitChunkOut {
  const raw = out && typeof out === "object" ? (out as Record<string, unknown>) : {};
  const complete = Boolean(raw.complete) || raw.status === "committed" || Boolean(raw.already_committed);
  const processed = Number(raw.processed ?? 0);
  const counts =
    raw.counts && typeof raw.counts === "object"
      ? (raw.counts as Record<string, unknown>)
      : raw;
  return { complete, processed, counts, raw };
}

export type PosImportWarningRow = {
  row_number: number;
  warnings: string[];
  draft_incomplete_fields: string[];
};

export type PosImportRowErrorRow = {
  row_number?: number | null;
  field?: string | null;
  code?: string | null;
  message?: string | null;
};

export function groupCommitWarningErrorRows(rows: PosImportRowErrorRow[]): PosImportWarningRow[] {
  const byRow = new Map<number, { warnings: string[]; draft_incomplete_fields: string[] }>();
  for (const r of rows ?? []) {
    const rowNumber = Number(r?.row_number ?? 0);
    if (!byRow.has(rowNumber)) byRow.set(rowNumber, { warnings: [], draft_incomplete_fields: [] });
    const entry = byRow.get(rowNumber)!;
    const code = String(r?.code ?? "");
    const field = r?.field == null ? "" : String(r.field);
    if (code === "draft_incomplete") {
      if (field) entry.draft_incomplete_fields.push(field);
    } else if (code) {
      entry.warnings.push(code);
    } else if (r?.message) {
      entry.warnings.push(String(r.message));
    }
  }
  return [...byRow.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([row_number, v]) => ({ row_number, warnings: v.warnings, draft_incomplete_fields: v.draft_incomplete_fields }));
}

export async function readCommitWarningRows(
  readPage: (from: number, to: number) => Promise<{ data: PosImportRowErrorRow[] | null; error: unknown }>,
  pageSize = 1000,
  maxRows = 25000,
): Promise<{ warningRowsCount: number; warningRows: PosImportWarningRow[]; warningsUnavailable: boolean }> {
  const allErrRows: PosImportRowErrorRow[] = [];
  for (let from = 0; from < maxRows; from += pageSize) {
    const to = from + pageSize - 1;
    const { data, error } = await readPage(from, to);
    if (error) {
      return { warningRowsCount: 0, warningRows: [], warningsUnavailable: true };
    }
    const page = (data ?? []) as PosImportRowErrorRow[];
    allErrRows.push(...page);
    if (page.length < pageSize) break;
  }
  const grouped = groupCommitWarningErrorRows(allErrRows);
  return { warningRowsCount: grouped.length, warningRows: grouped.slice(0, 50), warningsUnavailable: false };
}
