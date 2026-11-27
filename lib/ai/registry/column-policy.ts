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
  // their own menu (searchMenu tool, ported to the registry) — not a payment/order amount,
  // and not writable by any registry action (price_change stays a separate, non-registry
  // approval action for now). Reviewed 2026-11-27.
  "menu_items.price",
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
