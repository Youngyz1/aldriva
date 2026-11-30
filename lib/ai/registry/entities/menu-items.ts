/**
 * lib/ai/registry/entities/menu-items.ts
 *
 * First registry port (commit 2): the searchMenu tool's entity definition.
 * Declares scope and the column allowlist; organizer-tools.ts's searchMenu
 * function consumes this definition instead of hardcoding "organizer_id"
 * and the raw select string, but keeps its own filtering/mapping/screening
 * logic — this is a scope/column-safety port, not a full generic executor.
 */

import type { EntityDefinition } from "../types";

export const MENU_ITEMS_SEARCH_ENTITY: EntityDefinition = {
  toolName: "searchMenu",
  table: "menu_items",
  scope: { kind: "direct", column: "organizer_id" },
  // menu_items.price has a reviewed denylist exception (column-policy.ts) — see there
  // for why it's safe to expose despite matching the money-column pattern.
  safeColumns: ["id", "name", "description", "price", "is_active", "is_sold_out", "dietary_tags"],
  capability: "hasMenu",
  // Commit 16a: this same object is reused — not duplicated — as the
  // "menu_items_read" entity for the generic list_records/count_records
  // tools (lib/ai/registry/generic-reads.ts). searchMenu's own hand-written
  // function (organizer-tools.ts) never reads these fields, so this is
  // purely additive to the existing consumer.
  allowedFilterColumns: ["is_sold_out", "is_active"],
  allowedFilterValues: {
    is_sold_out: ["true", "false"],
    is_active: ["true", "false"],
  },
  rowCap: 50,
};
