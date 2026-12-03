/**
 * Pure POS Phase 1 CSV parser/normalizer (no I/O, no server-only).
 *
 * Contract sources:
 * - docs/handoff/pos-phase1-import-appendix.md (D3, E.4, Q1/Q3/Q4/Q8/Q9)
 * - db/migration_289_pos_import_staging.sql (stage_rows shape/limits)
 * - db/migration_290_pos_import_commit.sql:5-13 (normalized keys)
 *
 * row_number is the CSV record number: header = 1; a newline inside quotes does not advance it; empty lines count.
 *
 * Status contract: parser emits only "valid", "draft_incomplete", or "error". It never emits "pending". "warning"
 * remains in the status type (289/290 accept it), but the parser currently never emits it; 290 owns the
 * non-inventory_item description>1000 truncation warning at commit time (290:665-671,875-876). 290 processes
 * valid/warning/draft_incomplete and commits them (draft_incomplete stays draft_incomplete). Server staging must send
 * each parser row as returned and must refuse to proceed if any row has status "pending".
 *
 * Money/quantity validation:
 * - selling_price: validated via money.ts parseDecimalToMinor(text,currency) (D3/currency exponent),
 *   normalized as decimal text via minorToDecimalString.
 * - min_stock/reorder_quantity/opening_stock: validated via money.ts parseQuantityToThousandths (max 3 decimals).
 * - cost_price: parsed locally with strict decimal text + BigInt validation (no JS number parsing) for up to 4
 *   decimals because money.ts parseDecimalToMinor enforces currency exponent; migration 290 allows cost_price
 *   scale(trim_scale(cost)) <= 4 regardless of currency exponent (290:598-600).
 */

import {
  MoneyError,
  minorToDecimalString,
  parseDecimalToMinor,
  parseQuantityToThousandths,
} from "./money.ts";

export const POS_IMPORT_NORMALIZED_KEYS = [
  "row_kind",
  "name",
  "sku",
  "barcode",
  "description",
  "category",
  "unit",
  "item_type",
  "cost_price",
  "selling_price",
  "min_stock",
  "reorder_quantity",
  "opening_stock",
  "section",
  "service_category",
  "booking_mode",
  "price_type",
  "publish",
] as const;

export type PosImportNormalizedKey = (typeof POS_IMPORT_NORMALIZED_KEYS)[number];

export type PosImportRowStatus = "valid" | "warning" | "draft_incomplete" | "error";
export type PosImportMatchKind = null;

export interface PosImportNormalizedRow {
  row_number: number;
  raw: Record<string, string>;
  normalized: Record<PosImportNormalizedKey, string>;
  status: PosImportRowStatus;
  match_kind: PosImportMatchKind;
}

export interface PosImportRowError {
  row_number: number;
  severity: "warning" | "error";
  field: string | null;
  code: string;
  message: string;
}

export interface ParseCsvOptions {
  /** Canonical key -> source header name in the CSV file. */
  headerMapping: Partial<Record<PosImportNormalizedKey, string>>;
  /** Business currency ISO code, required for selling_price D3 validation. */
  currency: string;
}

export interface ParseCsvResult {
  rows: PosImportNormalizedRow[];
  errors: PosImportRowError[];
  /** If true, caller must save nothing and show file-level refusal. */
  refused: boolean;
  refusal?: PosImportRowError;
}

export interface StageRowsChunk {
  rows: PosImportNormalizedRow[];
  errors: PosImportRowError[];
}

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_DATA_ROWS = 5000;
const MAX_COLUMNS = 100;
const MAX_CELL_CHARS = 2000;
const MAX_ROW_BYTES = 131072;
const MAX_ERRORS_PER_FILE = 25000;
const MAX_ERRORS_PER_CALL = 2000;
const MAX_ROWS_PER_CALL = 500;
const MAX_MESSAGE_CHARS = 500;

export const ALLOWED_ROW_KINDS = ["product", "menu_item", "service", "inventory_item"] as const;
export const ALLOWED_ITEM_TYPES = [
  "product",
  "raw_material",
  "supply",
  "packaging",
  "asset",
  "spare_part",
  "internal",
] as const;
export const PRICE_TYPES = ["one_time", "subscription"] as const;
export const BOOKING_MODES = ["timed", "date_only"] as const;
export const PUBLISH_TRUE_VALUES = ["true", "1", "yes"] as const;
export const PUBLISH_FALSE_VALUES = ["false", "0", "no"] as const;
export const PUBLISH_VALUES = [...PUBLISH_TRUE_VALUES, ...PUBLISH_FALSE_VALUES] as const;

const ALLOWED_ROW_KINDS_SET = new Set<string>(ALLOWED_ROW_KINDS);
const ALLOWED_ITEM_TYPES_SET = new Set<string>(ALLOWED_ITEM_TYPES);
const PRICE_TYPES_SET = new Set<string>(PRICE_TYPES);
const BOOKING_MODES_SET = new Set<string>(BOOKING_MODES);
const PUBLISH_TRUE_SET = new Set<string>(PUBLISH_TRUE_VALUES);
const PUBLISH_FALSE_SET = new Set<string>(PUBLISH_FALSE_VALUES);

const HEADER_ALIASES: Record<PosImportNormalizedKey, string[]> = {
  row_kind: ["row kind", "kind", "type", "row_type", "record type"],
  name: ["name", "product", "item name", "title", "product name", "item"],
  sku: ["sku", "code", "item code", "product code", "sku code"],
  barcode: ["barcode", "ean", "upc", "barcode number"],
  description: ["description", "desc", "product description", "details"],
  category: ["category", "product category", "group"],
  unit: ["unit", "uom", "unit of measure"],
  item_type: ["item type", "inventory type", "item_type"],
  cost_price: ["cost price", "cost", "cost_price", "unit cost", "purchase price"],
  selling_price: ["selling price", "price", "sale price", "sell price", "selling_price", "unit price"],
  min_stock: ["min stock", "minimum stock", "min_stock", "reorder level", "minimum quantity"],
  reorder_quantity: ["reorder quantity", "reorder qty", "reorder_quantity", "reorder amount"],
  opening_stock: ["opening stock", "stock", "quantity", "qty", "opening qty", "opening quantity", "on hand"],
  section: ["section", "menu section", "menu_section"],
  service_category: ["service category", "service_category", "category name"],
  booking_mode: ["booking mode", "booking_mode"],
  price_type: ["price type", "price_type"],
  publish: ["publish", "published", "is active", "is_active", "active"],
};

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function charLength(text: string): number {
  return Array.from(text).length;
}

function isDecimalOver999999_99(value: string): boolean {
  const trimmed = value.trim().replace(/^-/, "");
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return false;
  const [intPart, fracPart = ""] = trimmed.split(".");
  if (intPart.length > 6) return true;
  if (intPart.length < 6) return false;
  // intPart length == 6, compare to 999999.99
  if (intPart !== "999999") return intPart > "999999";
  const frac = (fracPart + "00").slice(0, 2);
  return frac > "99";
}

function jsonbText(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => jsonbText(v)).join(", ")}]`;
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}: ${jsonbText(obj[k])}`).join(", ")}}`;
  }
  return JSON.stringify(value);
}

function truncateMessage(message: string): string {
  if (message.length <= MAX_MESSAGE_CHARS) return message;
  return message.slice(0, MAX_MESSAGE_CHARS);
}

function fileRefusal(code: string, message: string): ParseCsvResult {
  const refusal: PosImportRowError = {
    row_number: 0,
    severity: "error",
    field: null,
    code,
    message: truncateMessage(message),
  };
  return { rows: [], errors: [refusal], refused: true, refusal };
}

function makeEmptyNormalized(): Record<PosImportNormalizedKey, string> {
  const out = {} as Record<PosImportNormalizedKey, string>;
  for (const key of POS_IMPORT_NORMALIZED_KEYS) out[key] = "";
  return out;
}

function normalizeHeaderToken(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");
}

export function suggestMapping(headers: string[]): Partial<Record<PosImportNormalizedKey, string>> {
  const suggestions: Partial<Record<PosImportNormalizedKey, string>> = {};
  const normalizedHeaders = headers.map((h) => ({ raw: h, norm: normalizeHeaderToken(h) }));
  for (const key of POS_IMPORT_NORMALIZED_KEYS) {
    const aliases = new Set([normalizeHeaderToken(key), ...HEADER_ALIASES[key].map(normalizeHeaderToken)]);
    const found = normalizedHeaders.find((h) => aliases.has(h.norm));
    if (found) suggestions[key] = found.raw;
  }
  return suggestions;
}

export type InspectCsvHeadersResult =
  | { refused: false; headers: string[] }
  | { refused: true; refusal: PosImportRowError; rows: []; errors: PosImportRowError[] };

/** Header inspection using the same parser internals and refusal rules as parseCsv up to and including duplicate headers. */
export function inspectCsvHeaders(textOrBytes: string | Uint8Array): InspectCsvHeadersResult {
  const rawBytes =
    typeof textOrBytes === "string" ? new TextEncoder().encode(textOrBytes) : textOrBytes;
  if (rawBytes.byteLength > MAX_FILE_BYTES) {
    const r = fileRefusal("csv_file_too_large", `File exceeds ${MAX_FILE_BYTES} bytes (2 MB limit)`);
    return { refused: true, refusal: r.refusal!, rows: [], errors: r.errors };
  }
  if (hasBinaryOrXlsxSignature(rawBytes)) {
    const r = fileRefusal("csv_binary_file", "Binary/XLSX content is not allowed; save as CSV UTF-8 (comma delimited)");
    return { refused: true, refusal: r.refusal!, rows: [], errors: r.errors };
  }

  let decoded: string;
  if (typeof textOrBytes === "string") {
    decoded = textOrBytes;
  } else {
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(textOrBytes);
    } catch {
      const r = fileRefusal("csv_bad_encoding", "File is not valid UTF-8. Save as CSV UTF-8 (comma delimited)");
      return { refused: true, refusal: r.refusal!, rows: [], errors: r.errors };
    }
  }
  const text = stripBom(decoded);
  if (text.trim() === "") {
    const r = fileRefusal("csv_empty_file", "CSV file is empty");
    return { refused: true, refusal: r.refusal!, rows: [], errors: r.errors };
  }

  const firstLineEnd = text.search(/\r\n|\n|\r/);
  const headerLine = firstLineEnd === -1 ? text : text.slice(0, firstLineEnd);
  if (detectBadDelimiter(headerLine)) {
    const r = fileRefusal("csv_bad_delimiter", "CSV delimiter must be comma. Save as CSV UTF-8 (comma delimited)");
    return { refused: true, refusal: r.refusal!, rows: [], errors: r.errors };
  }

  const { records, parseError } = parseCsvRecords(text);
  if (parseError) {
    return { refused: true, refusal: parseError, rows: [], errors: [parseError] };
  }
  if (records.length === 0) {
    const r = fileRefusal("csv_empty_file", "CSV file is empty");
    return { refused: true, refusal: r.refusal!, rows: [], errors: r.errors };
  }

  const headerRecord = records[0];
  const headers = headerRecord.cells.map((h) => h.replace(/^\uFEFF/, ""));
  if (headers.length > MAX_COLUMNS) {
    const r = fileRefusal("csv_too_many_columns", `CSV has ${headers.length} columns; max is ${MAX_COLUMNS}`);
    return { refused: true, refusal: r.refusal!, rows: [], errors: r.errors };
  }
  for (let i = 0; i < headers.length; i += 1) {
    if (headers[i].length > MAX_CELL_CHARS) {
      const r = fileRefusal("csv_cell_too_large", `Header column ${i + 1} exceeds ${MAX_CELL_CHARS} characters`);
      return { refused: true, refusal: r.refusal!, rows: [], errors: r.errors };
    }
  }

  const headerIndexByNorm = new Map<string, number[]>();
  headers.forEach((h, idx) => {
    const norm = normalizeHeaderToken(h);
    if (!norm) return;
    const arr = headerIndexByNorm.get(norm) ?? [];
    arr.push(idx);
    headerIndexByNorm.set(norm, arr);
  });
  for (const [, idxs] of headerIndexByNorm.entries()) {
    if (idxs.length > 1) {
      const r = fileRefusal("csv_duplicate_header", `Duplicate header "${headers[idxs[0]]}" (${normalizeHeaderToken(headers[idxs[0]])})`);
      return { refused: true, refusal: r.refusal!, rows: [], errors: r.errors };
    }
  }

  return { refused: false, headers };
}

function hasBinaryOrXlsxSignature(input: string | Uint8Array): boolean {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input.slice(0, 8192))
      : input.slice(0, 8192);
  // ZIP/XLSX signature: PK\x03\x04
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return true;
  }
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x00) return true;
  }
  return false;
}

function detectBadDelimiter(headerLine: string): boolean {
  const hasComma = headerLine.includes(",");
  if (hasComma) return false;
  return headerLine.includes(";") || headerLine.includes("\t");
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

interface ParsedCsvRecord {
  rowNumber: number;
  cells: string[];
}

function parseCsvRecords(text: string): { records: ParsedCsvRecord[]; parseError?: PosImportRowError } {
  const records: ParsedCsvRecord[] = [];
  let current: string[] = [];
  let field = "";
  let inQuotes = false;
  let rowNumber = 1;

  const pushField = () => {
    current.push(field);
    field = "";
  };
  const pushRecord = () => {
    records.push({ rowNumber, cells: current });
    current = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        // Treat quote inside unquoted field as literal for leniency; validation happens elsewhere.
        field += ch;
      }
      continue;
    }
    if (ch === ",") {
      pushField();
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      pushField();
      pushRecord();
      rowNumber += 1;
      if (ch === "\r" && next === "\n") i += 1;
      continue;
    }
    field += ch;
  }

  if (inQuotes) {
    return {
      records,
      parseError: {
        row_number: rowNumber,
        severity: "error",
        field: null,
        code: "csv_parse_error",
        message: truncateMessage(`Unclosed quoted field at record ${rowNumber}`),
      },
    };
  }

  // Flush final record if the file does not end with a newline.
  if (field.length > 0 || current.length > 0 || records.length === 0) {
    // Avoid adding a phantom record when text is empty; empty handled earlier.
    if (text.length > 0) {
      pushField();
      pushRecord();
    }
  }

  return { records };
}

function isRowEmpty(cells: string[]): boolean {
  return cells.every((c) => c.trim() === "");
}

function normalizeDecimalText(value: string): string {
  const trimmed = value.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return trimmed;
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [intPart, fracPart = ""] = unsigned.split(".");
  const intNorm = intPart.replace(/^0+(?=\d)/, "");
  const fracNorm = fracPart.replace(/0+$/, "");
  const body = fracNorm.length > 0 ? `${intNorm}.${fracNorm}` : intNorm;
  return negative && body !== "0" ? `-${body}` : body;
}

function parseExactDecimalToNormalizedString(value: string, maxDecimals: number, field: string): string {
  const trimmed = value.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new MoneyError("pos_money_bad_format", `${field} must be a decimal string`);
  }
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [intPart, fracPart = ""] = unsigned.split(".");
  if (fracPart.length > maxDecimals) {
    const excess = fracPart.slice(maxDecimals);
    if (/[1-9]/.test(excess)) {
      throw new MoneyError(
        "pos_money_bad_decimals",
        `${field} has nonzero digits beyond ${maxDecimals} decimal(s)`,
      );
    }
  }
  // Validate integer digits via BigInt conversion (no JS number parsing).
  BigInt(intPart);
  if (fracPart.length > 0) BigInt(fracPart);
  return normalizeDecimalText((negative ? "-" : "") + unsigned);
}

function addRowError(
  errors: PosImportRowError[],
  rowNumber: number,
  field: string | null,
  code: string,
  message: string,
  severity: "warning" | "error" = "error",
): void {
  errors.push({
    row_number: rowNumber,
    severity,
    field,
    code,
    message: truncateMessage(message),
  });
}

function jsonbObjectByteSize(obj: Record<string, string>): number {
  return utf8ByteLength(jsonbText(obj));
}

function getCell(cells: string[], index: number): string {
  return (cells[index] ?? "").trim();
}

function isMissing(value: string): boolean {
  return value.trim() === "";
}

function isPublishTrue(value: string): boolean {
  return PUBLISH_TRUE_SET.has(value.trim().toLowerCase());
}

function isPublishFalseOrBlank(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v === "" || PUBLISH_FALSE_SET.has(v);
}

export function csvSafeCell(value: unknown): string {
  const text = value == null ? "" : String(value);
  if (/^[=\+\-@\t\r]/.test(text)) return `'${text}`;
  return text;
}

export function parseCsv(textOrBytes: string | Uint8Array, options: ParseCsvOptions): ParseCsvResult {
  const rawBytes =
    typeof textOrBytes === "string" ? new TextEncoder().encode(textOrBytes) : textOrBytes;
  if (rawBytes.byteLength > MAX_FILE_BYTES) {
    return fileRefusal("csv_file_too_large", `File exceeds ${MAX_FILE_BYTES} bytes (2 MB limit)`);
  }
  if (hasBinaryOrXlsxSignature(rawBytes)) {
    return fileRefusal("csv_binary_file", "Binary/XLSX content is not allowed; save as CSV UTF-8 (comma delimited)");
  }

  let decoded: string;
  if (typeof textOrBytes === "string") {
    decoded = textOrBytes;
  } else {
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(textOrBytes);
    } catch {
      return fileRefusal("csv_bad_encoding", "File is not valid UTF-8. Save as CSV UTF-8 (comma delimited)");
    }
  }
  const text = stripBom(decoded);
  if (text.trim() === "") {
    return fileRefusal("csv_empty_file", "CSV file is empty");
  }

  const firstLineEnd = text.search(/\r\n|\n|\r/);
  const headerLine = firstLineEnd === -1 ? text : text.slice(0, firstLineEnd);
  if (detectBadDelimiter(headerLine)) {
    return fileRefusal("csv_bad_delimiter", "CSV delimiter must be comma. Save as CSV UTF-8 (comma delimited)");
  }

  const { records, parseError } = parseCsvRecords(text);
  if (parseError) {
    return fileRefusal(parseError.code, parseError.message);
  }
  if (records.length === 0) {
    return fileRefusal("csv_empty_file", "CSV file is empty");
  }

  const headerRecord = records[0];
  const headers = headerRecord.cells.map((h) => h.replace(/^\uFEFF/, ""));
  if (headers.length > MAX_COLUMNS) {
    return fileRefusal("csv_too_many_columns", `CSV has ${headers.length} columns; max is ${MAX_COLUMNS}`);
  }
  for (let i = 0; i < headers.length; i += 1) {
    if (headers[i].length > MAX_CELL_CHARS) {
      return fileRefusal("csv_cell_too_large", `Header column ${i + 1} exceeds ${MAX_CELL_CHARS} characters`);
    }
  }

  const headerIndexByNorm = new Map<string, number[]>();
  headers.forEach((h, idx) => {
    const norm = normalizeHeaderToken(h);
    if (!norm) return;
    const arr = headerIndexByNorm.get(norm) ?? [];
    arr.push(idx);
    headerIndexByNorm.set(norm, arr);
  });
  for (const [norm, idxs] of headerIndexByNorm.entries()) {
    if (idxs.length > 1) {
      return fileRefusal("csv_duplicate_header", `Duplicate header "${headers[idxs[0]]}" (${norm})`);
    }
  }

  const missingMappings: string[] = [];
  if (!options.headerMapping.row_kind) missingMappings.push("row_kind");
  if (!options.headerMapping.name) missingMappings.push("name");
  if (!options.headerMapping.sku && !options.headerMapping.barcode) missingMappings.push("sku|barcode");
  if (missingMappings.length > 0) {
    return fileRefusal(
      "csv_missing_required_mapping",
      `Missing required header mapping: ${missingMappings.join(", ")}`,
    );
  }

  // Resolve mapping: canonical key -> column index
  const colIndexByKey = new Map<PosImportNormalizedKey, number>();
  for (const key of POS_IMPORT_NORMALIZED_KEYS) {
    const source = options.headerMapping[key];
    if (!source) continue;
    const norm = normalizeHeaderToken(source);
    const idxs = headerIndexByNorm.get(norm);
    if (!idxs || idxs.length === 0) {
      return fileRefusal("csv_missing_mapped_header", `Mapped header for ${key} not found: "${source}"`);
    }
    colIndexByKey.set(key, idxs[0]);
  }

  const rows: PosImportNormalizedRow[] = [];
  const errors: PosImportRowError[] = [];

  const dataRecords = records.slice(1).filter((r) => !isRowEmpty(r.cells));
  if (dataRecords.length > MAX_DATA_ROWS) {
    return fileRefusal("csv_too_many_rows", `CSV has ${dataRecords.length} data rows; max is ${MAX_DATA_ROWS}`);
  }

  for (const record of dataRecords) {
    const rowNumber = record.rowNumber;
    const rowErrorsBefore = errors.length;
    if (record.cells.length > MAX_COLUMNS) {
      addRowError(errors, rowNumber, null, "csv_too_many_columns", `Row has ${record.cells.length} columns; max is ${MAX_COLUMNS}`);
    }
    for (let c = 0; c < record.cells.length; c += 1) {
      if (record.cells[c].length > MAX_CELL_CHARS) {
        addRowError(errors, rowNumber, headers[c] ?? null, "csv_cell_too_large", `Cell exceeds ${MAX_CELL_CHARS} characters`);
        break;
      }
    }

    const raw: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c] || `column_${c + 1}`;
      raw[key] = record.cells[c] ?? "";
    }

    const normalized = makeEmptyNormalized();
    for (const key of POS_IMPORT_NORMALIZED_KEYS) {
      const idx = colIndexByKey.get(key);
      normalized[key] = idx === undefined ? "" : getCell(record.cells, idx);
    }
    const rowKind = normalized.row_kind.trim().toLowerCase();
    if (isMissing(normalized.row_kind) || !ALLOWED_ROW_KINDS_SET.has(rowKind)) {
      addRowError(errors, rowNumber, "row_kind", "pos_import_bad_kind", "row_kind is required and must be one of: product, menu_item, service, inventory_item");
    } else {
      normalized.row_kind = rowKind;
    }

    const name = normalized.name.trim();
    normalized.name = name;
    if (isMissing(name)) {
      addRowError(errors, rowNumber, "name", "pos_import_missing_fundamental", "name is required");
    }

    normalized.sku = normalized.sku.trim();
    normalized.barcode = normalized.barcode.trim();
    if (isMissing(normalized.sku) && isMissing(normalized.barcode)) {
      addRowError(errors, rowNumber, "sku", "pos_import_missing_fundamental", "sku or barcode is required");
    }

    normalized.description = normalized.description.trim();
    if (!isMissing(normalized.description) && charLength(normalized.description) > 1000) {
      if (normalized.row_kind === "inventory_item") {
        // 290:661-664
        addRowError(errors, rowNumber, "description", "pos_import_bad_description", "Description too long for inventory item");
      }
      // 290:665-671,875-876 own the non-inventory_item >1000 truncation warning at commit time; parser must not duplicate it.
    }
    normalized.category = normalized.category.trim();
    normalized.unit = normalized.unit.trim();
    normalized.section = normalized.section.trim();
    normalized.service_category = normalized.service_category.trim();
    normalized.booking_mode = normalized.booking_mode.trim().toLowerCase();
    normalized.price_type = normalized.price_type.trim().toLowerCase();
    normalized.publish = normalized.publish.trim().toLowerCase();

    const itemType = normalized.item_type.trim().toLowerCase();
    if (!isMissing(itemType)) {
      if (!ALLOWED_ITEM_TYPES_SET.has(itemType)) {
        addRowError(errors, rowNumber, "item_type", "pos_import_bad_item_type", "item_type is invalid");
      } else {
        normalized.item_type = itemType;
      }
    } else {
      normalized.item_type = "";
    }

    // Money/quantity validation through money.ts / strict decimal rules.
    const currency = options.currency;
    if (!isMissing(normalized.cost_price)) {
      try {
        normalized.cost_price = parseExactDecimalToNormalizedString(normalized.cost_price, 4, "cost_price");
        if (normalized.cost_price.startsWith("-")) {
          addRowError(errors, rowNumber, "cost_price", "pos_import_bad_number", "cost_price must be >= 0");
        }
      } catch (e) {
        const msg = e instanceof MoneyError ? e.message : "Invalid cost_price";
        addRowError(errors, rowNumber, "cost_price", e instanceof MoneyError && e.code === "pos_money_bad_decimals" ? "pos_money_bad_decimals" : "pos_import_bad_number", msg);
      }
    } else {
      normalized.cost_price = "";
    }

    if (!isMissing(normalized.selling_price)) {
      try {
        const minor = parseDecimalToMinor(normalized.selling_price.trim(), currency);
        if (minor < BigInt(0)) {
          addRowError(errors, rowNumber, "selling_price", "pos_import_bad_number", "selling_price must be >= 0");
        } else {
          normalized.selling_price = normalizeDecimalText(minorToDecimalString(minor, currency));
        }
      } catch (e) {
        const msg = e instanceof MoneyError ? e.message : "Invalid selling_price";
        const code =
          e instanceof MoneyError && e.code === "pos_money_bad_decimals"
            ? "pos_money_bad_decimals"
            : e instanceof MoneyError && e.code === "pos_money_bad_currency"
              ? "pos_money_bad_currency"
              : "pos_import_bad_number";
        addRowError(errors, rowNumber, "selling_price", code, msg);
      }
    } else {
      normalized.selling_price = "";
    }

    for (const qtyField of ["min_stock", "reorder_quantity", "opening_stock"] as const) {
      if (!isMissing(normalized[qtyField])) {
        try {
          const thousandths = parseQuantityToThousandths(normalized[qtyField].trim());
          if (thousandths < BigInt(0)) {
            addRowError(errors, rowNumber, qtyField, "pos_import_bad_number", `${qtyField} must be >= 0`);
          } else {
            // normalize to decimal string with up to 3 decimals, no trailing zero noise
            const abs = thousandths < BigInt(0) ? -thousandths : thousandths;
            const whole = abs / BigInt(1000);
            const frac = abs % BigInt(1000);
            const fracStr = frac.toString().padStart(3, "0").replace(/0+$/, "");
            normalized[qtyField] = fracStr ? `${whole.toString()}.${fracStr}` : whole.toString();
          }
        } catch (e) {
          const msg = e instanceof MoneyError ? e.message : `Invalid ${qtyField}`;
          addRowError(errors, rowNumber, qtyField, e instanceof MoneyError && e.code === "pos_money_bad_decimals" ? "pos_money_bad_decimals" : "pos_import_bad_number", msg);
        }
      } else {
        normalized[qtyField] = "";
      }
    }

    // Q3: publish applies only to menu_item and service rows; ignored for product and inventory_item.
    if (normalized.row_kind === "menu_item" || normalized.row_kind === "service") {
      if (!isMissing(normalized.publish) && !isPublishTrue(normalized.publish) && !isPublishFalseOrBlank(normalized.publish)) {
        addRowError(errors, rowNumber, "publish", "pos_import_bad_publish", "publish must be true/false/1/0/yes/no");
      } else if (isPublishTrue(normalized.publish)) {
        normalized.publish = "true";
      } else if (isPublishFalseOrBlank(normalized.publish)) {
        normalized.publish = normalized.publish === "" ? "" : "false";
      }
    } else {
      normalized.publish = "";
    }

    // 290:538-540 - applies to all rows
    if (!isMissing(normalized.price_type) && !PRICE_TYPES_SET.has(normalized.price_type)) {
      addRowError(errors, rowNumber, "price_type", "pos_import_bad_price_type", `price_type must be one of: ${PRICE_TYPES.join(", ")}`);
    }

    // 290:535-537, 222:4-24 - applies to all rows
    if (!isMissing(normalized.booking_mode) && !BOOKING_MODES_SET.has(normalized.booking_mode)) {
      addRowError(errors, rowNumber, "booking_mode", "pos_import_bad_booking_mode", `booking_mode must be one of: ${BOOKING_MODES.join(", ")}`);
    }

    // draft_incomplete per appendix Q1/Q3/Q4/Q8 and migration 290 pure-checkable logic.
    // DB-dependent checks (organizer/section existence, existing links, batch defaults) are not guessed here.
    const hasFundamentals = !isMissing(normalized.name) && !(isMissing(normalized.sku) && isMissing(normalized.barcode));
    const hasRowKind = ALLOWED_ROW_KINDS_SET.has(normalized.row_kind);
    let status: PosImportRowStatus = "valid";
    const rowHasError = errors.slice(rowErrorsBefore).some((e) => e.severity === "error");
    if (rowHasError || !hasFundamentals || !hasRowKind) {
      status = "error";
    } else if (normalized.row_kind !== "inventory_item") {
      const draftFields: string[] = [];
      if (normalized.row_kind === "product") {
        // 290:823-826
        if (charLength(normalized.name) < 3 || charLength(normalized.name) > 180) {
          draftFields.push("name");
        }
        // 290:823-826 (v_sellable_desc is NULL or charLength(btrim(v_sellable_desc)) < 20)
        if (isMissing(normalized.description) || charLength(normalized.description.trim()) < 20) {
          draftFields.push("description");
        }
      } else if (normalized.row_kind === "menu_item") {
        // 290:786-788
        if (charLength(normalized.name) < 1 || charLength(normalized.name) > 80) {
          draftFields.push("name");
        }
        // 290:772-782 - Q8: menu item price missing/invalid => draft_incomplete
        if (isMissing(normalized.selling_price)) {
          draftFields.push("price");
        } else {
          // 290:775-782 precision/range checks on numeric(12,2)
          const sellParts = normalized.selling_price.replace(/^-/, "").split(".");
          const sellDecimals = sellParts[1]?.length ?? 0;
          if (sellDecimals > 2) {
            draftFields.push("price_precision");
          } else if (isDecimalOver999999_99(normalized.selling_price)) {
            draftFields.push("price_range");
          }
        }
        // 290:783-785
        if (charLength(normalized.description) > 500) {
          draftFields.push("description_length");
        }
        // Q4/290:745-770 section missing/unknown is draft_incomplete, but batch default may apply and
        // DB existence is unknown to pure parser. Do not guess; leave to server/290.
      } else if (normalized.row_kind === "service") {
        // 290:793-795
        if (charLength(normalized.name) < 1 || charLength(normalized.name) > 120) {
          draftFields.push("title");
        }
        // 290:796-803 service price optional; precision/range only when present
        if (!isMissing(normalized.selling_price)) {
          const sellParts = normalized.selling_price.replace(/^-/, "").split(".");
          const sellDecimals = sellParts[1]?.length ?? 0;
          if (sellDecimals > 2) {
            draftFields.push("price_precision");
          } else if (isDecimalOver999999_99(normalized.selling_price)) {
            draftFields.push("price_range");
          }
        }
        // 290:804-806
        if (charLength(normalized.description) > 2000) {
          draftFields.push("description_length");
        }
      }
      if (draftFields.length > 0) {
        status = "draft_incomplete";
        for (const f of draftFields) {
          addRowError(errors, rowNumber, f, "pos_import_draft_incomplete", `Draft incomplete: missing or invalid ${f}`, "warning");
        }
      }
    }

    const rawBytesSize = jsonbObjectByteSize(raw);
    const normalizedBytesSize = jsonbObjectByteSize(normalized);
    if (rawBytesSize > MAX_ROW_BYTES || normalizedBytesSize > MAX_ROW_BYTES) {
      const which = rawBytesSize > MAX_ROW_BYTES && normalizedBytesSize > MAX_ROW_BYTES
        ? "raw and normalized"
        : rawBytesSize > MAX_ROW_BYTES
          ? "raw"
          : "normalized";
      addRowError(errors, rowNumber, null, "row_too_large", `Row ${which} JSON exceeds ${MAX_ROW_BYTES} bytes`);
      status = "error";
    }

    if (status !== "error" && status !== "draft_incomplete") {
      const hasWarning = errors.slice(rowErrorsBefore).some((e) => e.severity === "warning");
      status = hasWarning ? "warning" : "valid";
    }

    rows.push({ row_number: rowNumber, raw, normalized, status, match_kind: null });

    if (errors.length > MAX_ERRORS_PER_FILE) {
      return fileRefusal("csv_too_many_errors", `File exceeds ${MAX_ERRORS_PER_FILE} errors; save nothing`);
    }
  }

  if (errors.length > MAX_ERRORS_PER_FILE) {
    return fileRefusal("csv_too_many_errors", `File exceeds ${MAX_ERRORS_PER_FILE} errors; save nothing`);
  }

  return { rows, errors, refused: false };
}

/**
 * Split rows/errors into stage_rows RPC-sized chunks (max 500 rows, 2000 errors).
 * Each error stays in the chunk of its row. File-level refusals (row_number 0) are never staged.
 */
export function chunkRowsForStaging(rows: PosImportNormalizedRow[], errors: PosImportRowError[]): StageRowsChunk[] {
  const errorsByRow = new Map<number, PosImportRowError[]>();
  for (const err of errors) {
    const arr = errorsByRow.get(err.row_number) ?? [];
    arr.push(err);
    errorsByRow.set(err.row_number, arr);
  }

  const chunks: StageRowsChunk[] = [];
  let current: StageRowsChunk = { rows: [], errors: [] };

  const flush = () => {
    if (current.rows.length > 0 || current.errors.length > 0) {
      chunks.push(current);
      current = { rows: [], errors: [] };
    }
  };

  for (const row of rows) {
    const rowErrors = errorsByRow.get(row.row_number) ?? [];
    const wouldExceedRows = current.rows.length + 1 > MAX_ROWS_PER_CALL;
    const wouldExceedErrors = current.errors.length + rowErrors.length > MAX_ERRORS_PER_CALL;
    if (current.rows.length > 0 && (wouldExceedRows || wouldExceedErrors)) {
      flush();
    }
    if (rowErrors.length > MAX_ERRORS_PER_CALL) {
      // Should be impossible with MAX_ERRORS_PER_FILE, but keep deterministic: split errors alone.
      for (let i = 0; i < rowErrors.length; i += MAX_ERRORS_PER_CALL) {
        const slice = rowErrors.slice(i, i + MAX_ERRORS_PER_CALL);
        if (current.rows.length === 0 && current.errors.length === 0) {
          current.rows.push(row);
        }
        if (current.errors.length + slice.length > MAX_ERRORS_PER_CALL && current.errors.length > 0) flush();
        if (current.rows.length === 0) current.rows.push(row);
        current.errors.push(...slice);
        if (current.errors.length >= MAX_ERRORS_PER_CALL) flush();
      }
      continue;
    }
    current.rows.push(row);
    current.errors.push(...rowErrors);
  }

  // File-level refusals (row_number 0) are never staged; callers must handle ParseCsvResult.refused/refusal.
  flush();
  return chunks;
}


export interface PosImport290Lists {
  normalizedKeys: string[];
  rowKinds: string[];
  itemTypes: string[];
  priceTypes: string[];
  bookingModes: string[];
}

function extractSqlInList(sql: string, pattern: RegExp, label: string): string[] {
  const m = sql.match(pattern);
  if (!m) throw new Error(`drift: ${label} not found in migration 290 SQL`);
  return [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
}

export function extractPosImport290Lists(sql: string): PosImport290Lists {
  const headerBlock = sql.match(/Phase 1 CSV mapper must emit exactly these keys[\s\S]*?290 MUST NOT read any other normalized key\/alias\./);
  if (!headerBlock) throw new Error("drift: normalized key header (290:5-13) not found in migration 290 SQL");
  const allowed = new Set<string>(POS_IMPORT_NORMALIZED_KEYS as readonly string[]);
  const normalizedKeys: string[] = [];
  for (const line of headerBlock[0].split(/\r?\n/)) {
    for (const tok of line.matchAll(/\b[a-z_]+\b/g)) {
      const k = tok[0];
      if (allowed.has(k) && !normalizedKeys.includes(k)) normalizedKeys.push(k);
    }
  }

  const rowKinds = extractSqlInList(
    sql,
    /v_kind NOT IN \(([^)]+)\)\s*THEN/,
    "row kind validation (290:515)"
  );
  const itemTypes = extractSqlInList(
    sql,
    /v_item_type NOT IN \(([^)]+)\)/,
    "item_type validation (290:568)"
  );
  const priceTypes = extractSqlInList(
    sql,
    /v_price_type IS NOT NULL AND v_price_type NOT IN \(([^)]+)\)/,
    "price_type validation (290:538-540)"
  );
  const bookingModes = extractSqlInList(
    sql,
    /v_booking_mode IS NOT NULL AND v_booking_mode NOT IN \(([^)]+)\)/,
    "booking_mode validation (290:535-537)"
  );

  return { normalizedKeys, rowKinds, itemTypes, priceTypes, bookingModes };
}

export function assertPosImport290ListsMatch(sql: string): void {
  const lists = extractPosImport290Lists(sql);
  const eq = (actual: readonly string[], expected: readonly string[], name: string, sqlRef: string) => {
    const a = [...actual];
    const e = [...expected];
    if (a.length !== e.length || a.some((v, i) => v !== e[i])) {
      throw new Error(
        `drift: ${name} mismatch vs ${sqlRef}. parser=${JSON.stringify(e)} sql=${JSON.stringify(a)}`
      );
    }
  };
  eq(lists.normalizedKeys, POS_IMPORT_NORMALIZED_KEYS, "POS_IMPORT_NORMALIZED_KEYS", "db/migration_290_pos_import_commit.sql:5-13");
  eq(lists.rowKinds, ALLOWED_ROW_KINDS, "ALLOWED_ROW_KINDS", "db/migration_290_pos_import_commit.sql:515");
  eq(lists.itemTypes, ALLOWED_ITEM_TYPES, "ALLOWED_ITEM_TYPES", "db/migration_290_pos_import_commit.sql:568");
  eq(lists.priceTypes, PRICE_TYPES, "PRICE_TYPES", "db/migration_290_pos_import_commit.sql:538-540");
  eq(lists.bookingModes, BOOKING_MODES, "BOOKING_MODES", "db/migration_290_pos_import_commit.sql:535-537");
}
