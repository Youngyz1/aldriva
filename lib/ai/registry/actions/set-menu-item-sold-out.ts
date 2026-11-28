/**
 * lib/ai/registry/actions/set-menu-item-sold-out.ts
 *
 * FreeActionDefinition for setMenuItemSoldOut: a free action that executes immediately
 * (no stored proposal / confirm step, unlike the ActionDefinition-ported types), gated
 * by role + capability at call time. lib/ai/organizer-tools.ts's setMenuItemSoldOut()
 * is now a thin wrapper: it validates args through this definition's `fields`, checks
 * `minimumRole` instead of a hardcoded ENTITY_ROLES_CONTENT_WRITE reference, and calls
 * `execute` for the DB write. Field validators are intentionally non-rejecting
 * coercions (never throw) — today's behavior has no explicit menuItemId/isSoldOut
 * validation beyond type coercion, and this port must not add a new rejection path.
 *
 * minimumRole is ENTITY_ROLES_CONTENT_WRITE (owner/admin/manager/editor) because that
 * is what the live tool enforces today — read from lib/entity-auth.ts, not widened or
 * narrowed to ENTITY_ROLES_MANAGE (which excludes editor).
 */
import { ENTITY_ROLES_CONTENT_WRITE } from "@/lib/entity-auth";
import type { FreeActionDefinition } from "../types";
import { executeSetMenuItemSoldOut } from "./set-menu-item-sold-out-executor";

export interface SetMenuItemSoldOutParams {
  menuItemId: string;
  isSoldOut: boolean;
}

export const SET_MENU_ITEM_SOLD_OUT_ACTION: FreeActionDefinition<SetMenuItemSoldOutParams> = {
  type: "setMenuItemSoldOut",
  toolName: "setMenuItemSoldOut",
  table: "menu_items",
  scope: { kind: "direct", column: "organizer_id" },
  capability: "hasMenu",
  minimumRole: ENTITY_ROLES_CONTENT_WRITE,
  fields: {
    menuItemId: { validate: (value) => String(value ?? "") },
    isSoldOut: { validate: (value) => Boolean(value) },
  },
  writableColumns: ["is_sold_out", "updated_at"],
  execute: (params, ctx) => executeSetMenuItemSoldOut(params, ctx),
};
