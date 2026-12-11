import type { PosStockShortItem } from "./types";

export const POS_ERROR_HINTS = [
  "permission_escalation_denied",
  "pos_amount_too_large",
  "pos_bad_currency",
  "pos_bad_input",
  "pos_bad_payment",
  "pos_count_required",
  "pos_currency_locked",
  "pos_currency_mismatch",
  "pos_custom_forbidden",
  "pos_discount_forbidden",
  "pos_discount_too_large",
  "pos_forbidden",
  "pos_item_inactive",
  "pos_item_not_found",
  "pos_item_not_sellable",
  "pos_key_conflict",
  "pos_location_archived",
  "pos_permission_missing",
  "pos_price_missing",
  "pos_price_not_representable",
  "pos_price_override_forbidden",
  "pos_reason_required",
  "pos_register_branch_mismatch",
  "pos_register_business_immutable",
  "pos_register_busy",
  "pos_register_code_taken",
  "pos_register_inactive",
  "pos_register_location_archived",
  "pos_register_location_invalid",
  "pos_settings_missing",
  "pos_shift_not_open",
  "pos_stock_short",
  "pos_tender_short",
  "pos_untracked_disabled",
  "pos_void_not_allowed",
  "pos_refund_not_allowed",
  "pos_refund_insufficient_cash",
  "pos_zero_total",
] as const;

const HINT_SET = new Set<string>(POS_ERROR_HINTS);

export const POS_EXTRA_ERROR_KEYS = [
  "pos_unknown",
  "not_allowed",
  "generic_error",
  "invalid_input",
  "pos_bad_tax_rate",
  "pos_bad_tax_label",
  "pos_bad_tax_country",
  "pos_reports_migration_missing",
] as const;

export type MappedPosError = {
  code: string;
  messageKey: string;
  stockShort?: PosStockShortItem[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null) return null;
  return value as Record<string, unknown>;
}

function textOrNumberToString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export function parsePosStockShortDetail(details: unknown): PosStockShortItem[] | null {
  if (typeof details !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(details);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  if (parsed.length < 1 || parsed.length > 200) return null;
  const out: PosStockShortItem[] = [];
  for (const entry of parsed) {
    const rec = asRecord(entry);
    if (!rec) return null;
    const itemId = rec.item_id;
    const name = rec.name;
    const requested = textOrNumberToString(rec.requested);
    const available = textOrNumberToString(rec.available);
    if (typeof itemId !== "string" || typeof name !== "string") return null;
    if (requested === null || available === null) return null;
    out.push({ itemId, name, requested, available });
  }
  return out;
}

/**
 * True when PostgREST or Postgres says the function itself does not exist.
 * PGRST202 = schema-cache function lookup miss; 42883 = undefined_function.
 */
export function isMissingFunctionError(error: unknown): boolean {
  const rec = asRecord(error);
  const code = typeof rec?.code === "string" ? rec.code : "";
  return code === "PGRST202" || code === "42883";
}

export function mapPosError(error: unknown): MappedPosError {
  const rec = asRecord(error);
  const rawHint = rec?.hint;
  const hint = typeof rawHint === "string" ? rawHint.trim() : "";
  if (hint === "save_failed") {
    return { code: "generic_error", messageKey: "generic_error" };
  }
  if (hint && HINT_SET.has(hint)) {
    if (hint === "pos_stock_short") {
      const stockShort = parsePosStockShortDetail(rec?.details);
      if (stockShort) return { code: hint, messageKey: hint, stockShort };
    }
    return { code: hint, messageKey: hint };
  }
  return { code: "pos_unknown", messageKey: "pos_unknown" };
}

export type PosActionResult<T> =
  | { success: true; data: T }
  | { success: false; error: string; code: string; messageKey: string; stockShort?: PosStockShortItem[] };

export function posOk<T>(data: T): PosActionResult<T> {
  return { success: true, data };
}

export function posFail(code: string, messageKey?: string, stockShort?: PosStockShortItem[]): PosActionResult<never> {
  const key = messageKey ?? code;
  if (stockShort && stockShort.length > 0) {
    return { success: false, error: code, code, messageKey: key, stockShort };
  }
  return { success: false, error: code, code, messageKey: key };
}

export function logPosError(tag: string, error: unknown): void {
  const rec = typeof error === "object" && error !== null ? (error as Record<string, unknown>) : null;
  const code = typeof rec?.code === "string" ? rec.code : "unknown";
  const hint = typeof rec?.hint === "string" ? rec.hint : "none";
  console.error("[" + tag + "] code=" + code + " hint=" + hint);
}

