/**
 * lib/ai/registry/column-policy.ts
 *
 * Global denylist for registry entries. A column matching one of these
 * patterns can only be read or written by a registry entry that carries an
 * explicit, reviewed exception (REVIEWED_COLUMN_EXCEPTIONS) — never by
 * omission. The schema-contract test enforces this against every entry.
 */

export const DENYLIST_PATTERNS: readonly RegExp[] = [
  // Tokens / secrets
  /^lookup_token$/,
  /^tracking_token$/,
  /^share_token$/,
  /^token$/,
  /^token_hash$/,
  /^stripe_.*/,
  /^.*_secret$/,
  /^.*_api_key$/,
  // Money
  /^price$/,
  /^.*_price$/,
  /^.*_amount$/,
  /^.*_minor$/,
  /^currency$/,
  /^.*_currency$/,
  // Personal data
  /^customer_email$/,
  /^customer_phone$/,
  /^email$/,
  /^phone$/,
  /^.*_email$/,
  /^.*_phone$/,
];

/**
 * Columns explicitly reviewed and approved despite matching a denylist
 * pattern, keyed by "table.column". Each entry must document why it is safe
 * in the comment beside it — this list is meant to stay short.
 */
export const REVIEWED_COLUMN_EXCEPTIONS: ReadonlySet<string> = new Set([
  // menu_items.price: a public catalog listing price the organizer already displays on
  // their own menu (searchMenu tool, ported to the registry) — not a payment/order amount.
  // This is a READ exception only (see REVIEWED_WRITE_EXCEPTIONS below for the separate,
  // action-specific write review). Reviewed 2026-11-27.
  "menu_items.price",
  // orders.total_amount: commit 16a's orders_read generic entity. READ-ONLY (sum_records/
  // list_records only, no write path); the entity declares minimumRole ENTITY_ROLES_MANAGE
  // (owner/admin/manager) specifically because this column is money, a tighter bar than
  // the entity-less default (ENTITY_ROLES_ALL). Reviewed 2026-11-29.
  "orders.total_amount",
  // rental_bookings.rental_amount: commit 16a's rental_bookings_read generic entity.
  // READ-ONLY, same ENTITY_ROLES_MANAGE gate as above, for the same reason. Reviewed 2026-11-29.
  "rental_bookings.rental_amount",
]);

export function isColumnDenylisted(table: string, column: string): boolean {
  if (REVIEWED_COLUMN_EXCEPTIONS.has(`${table}.${column}`)) return false;
  return DENYLIST_PATTERNS.some((pattern) => pattern.test(column));
}

/**
 * Checks a full column list for an entity/action against the denylist.
 * Returns the offending columns (empty array = all clear).
 */
export function findDenylistedColumns(table: string, columns: readonly string[]): string[] {
  return columns.filter((column) => isColumnDenylisted(table, column));
}

/**
 * Columns a SPECIFIC action type is reviewed and approved to WRITE despite matching a
 * denylist pattern, keyed by "table.column" -> the one action type allowed to write it.
 * Deliberately separate from REVIEWED_COLUMN_EXCEPTIONS: being safe to read back (e.g.
 * a public catalog price) does not make a column safe for any action to write — each
 * write exception names exactly one action type, reviewed individually, and this list
 * is never consulted for read-exposure checks (findDenylistedColumns above is
 * unaffected by it).
 */
export const REVIEWED_WRITE_EXCEPTIONS: ReadonlyMap<string, string> = new Map([
  // menu_items.price: the organizer's own catalog price, changed only through
  // price_change's reviewed executor (scoped by organizer_id, writes price +
  // updated_at only, never products.price — products has no price column). Reviewed
  // 2026-11-28.
  ["menu_items.price", "price_change"],
  // promo_codes.min_subtotal_minor / fixed_off_minor / fixed_currency: not new writes —
  // this is the live confirm-side promo_code_create insert being ported onto the
  // registry (lib/ai/registry/actions/promo-code-create-executor.ts), scoped by
  // tenant_id = ctx.tenantId. Amounts are always stored in minor units with an ISO
  // currency code, matching promo_codes' existing schema. Reviewed 2026-11-28.
  ["promo_codes.min_subtotal_minor", "promo_code_create"],
  ["promo_codes.fixed_off_minor", "promo_code_create"],
  ["promo_codes.fixed_currency", "promo_code_create"],
]);

/**
 * Checks an action's writableColumns against the denylist, but a denylisted column is
 * only cleared when REVIEWED_WRITE_EXCEPTIONS names this EXACT actionType as its
 * approved writer — unlike findDenylistedColumns, the general READ exception
 * (REVIEWED_COLUMN_EXCEPTIONS) is never consulted here.
 */
export function findDenylistedWritableColumns(
  table: string,
  columns: readonly string[],
  actionType: string
): string[] {
  return columns.filter((column) => {
    if (!DENYLIST_PATTERNS.some((pattern) => pattern.test(column))) return false;
    return REVIEWED_WRITE_EXCEPTIONS.get(`${table}.${column}`) !== actionType;
  });
}
