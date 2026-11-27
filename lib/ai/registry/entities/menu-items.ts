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
};
