export const POS_IMPORT_HINTS = [
  "barcode_sku_conflict",
  "pos_forbidden",
  "pos_import_ambiguous_barcode",
  "pos_import_ambiguous_link",
  "pos_import_ambiguous_sku",
  "pos_import_bad_barcode",
  "pos_import_bad_booking_mode",
  "pos_import_bad_description",
  "pos_import_bad_input",
  "pos_import_bad_item_type",
  "pos_import_bad_kind",
  "pos_import_bad_name",
  "pos_import_bad_number",
  "pos_import_bad_price_decimals",
  "pos_import_bad_price_type",
  "pos_import_bad_sku",
  "pos_import_bad_status",
  "pos_import_bad_unit",
  "pos_import_file_already_committed",
  "pos_import_incomplete_rows",
  "pos_import_item_missing",
  "pos_import_link_item_conflict",
  "pos_import_link_owner_mismatch",
  "pos_import_location_inactive",
  "pos_import_missing_fundamental",
  "pos_import_pending_rows",
  "pos_import_row_too_large",
  "pos_import_too_many_errors",
  "pos_import_too_many_rows",
  "pos_import_vehicle_excluded",
  "pos_settings_missing",
] as const;

export type PosImportHint = typeof POS_IMPORT_HINTS[number];

const HINT_SET = new Set<string>(POS_IMPORT_HINTS);

export type MappedPosImportError = {
  code: string;
  messageKey: string;
};

export function mapPosImportHint(hint: unknown): MappedPosImportError {
  if (typeof hint === "string" && HINT_SET.has(hint)) {
    return { code: hint, messageKey: hint };
  }
  return { code: "pos_import_unknown", messageKey: "unknown" };
}

type ErrorLike = { hint?: unknown; message?: unknown; code?: unknown };

export function mapPosImportError(error: unknown): MappedPosImportError {
  if (error && typeof error === "object") {
    const e = error as ErrorLike;
    if (typeof e.hint === "string" && HINT_SET.has(e.hint)) {
      return { code: e.hint, messageKey: e.hint };
    }
    // Some callers may pass a known code directly.
    if (typeof e.code === "string" && HINT_SET.has(e.code)) {
      return { code: e.code, messageKey: e.code };
    }
  }
  return { code: "pos_import_unknown", messageKey: "unknown" };
}
