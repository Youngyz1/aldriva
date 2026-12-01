/**
 * lib/ai/registry/actions/price-change.ts
 *
 * ActionDefinition for price_change (menu_items only -- product prices are
 * Stripe-managed and always refused, see the executor). newPrice.validate is the one
 * unconditional rule (0-999,999.99), moved here unchanged from proposePriceChange so
 * propose and confirm share exactly one copy.
 *
 * Commit 13: itemId and itemType are no longer non-rejecting pass-throughs.
 *   - itemId must be a non-empty string. NOT a UUID-shape regex: despite
 *     proposePriceChangeDefinition's model-facing description calling it "the UUID",
 *     nothing in the executor or any existing fixture actually requires real UUID
 *     formatting -- it's an opaque id compared via .eq("id", ...), and every existing
 *     price_change test (round1 and confirm-registry) uses placeholder ids like
 *     "item-1"/"prod-own", not real UUIDs. A UUID regex here would reject every one of
 *     those stored proposals at confirm time and break pre-existing tests; "non-empty"
 *     is the rule that is actually true today.
 *   - itemType must be exactly "menu_item" or "product" -- anything else (missing,
 *     garbage) is now rejected before resolveFields ever returns. "product" itself
 *     stays valid here (not rejected by this check): the executor's own
 *     itemType !== "menu_item" branch is what refuses it, with its own message --
 *     separate from this shape check, and still not routed through propose-time's
 *     own, differently-worded refusal (see below).
 *
 * Two distinct, deliberately-NOT-unified refusal messages for itemType "product"
 * exist and both must keep their own exact wording:
 *   - propose-time (lib/ai/organizer-tools.ts's proposePriceChange): refuses before a
 *     proposal is ever created. Says "...can't be changed from here YET."
 *   - confirm-time (this action's executor): defensively refuses a pre-fix stale
 *     proposal that still has itemType "product" stored from before propose started
 *     refusing it. Says "...can't be changed from here." (no "yet").
 * Neither routes through the other.
 */
import { ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";
import type { ActionDefinition } from "../types";

export interface PriceChangeParams {
  itemType: "menu_item" | "product";
  itemId: string;
  newPrice: number;
}

export const PRICE_CHANGE_ACTION: ActionDefinition<PriceChangeParams> = {
  type: "price_change",
  toolName: "proposePriceChange",
  table: "menu_items",
  scope: { kind: "direct", column: "organizer_id" },
  minimumRole: ENTITY_ROLES_MANAGE,
  fields: {
    itemType: {
      validate: (value) => {
        const type = String(value ?? "");
        if (type !== "menu_item" && type !== "product") {
          throw new Error("Item type must be menu_item or product.");
        }
        return type;
      },
    },
    itemId: {
      validate: (value) => {
        const id = String(value ?? "").trim();
        if (!id) {
          throw new Error("Item ID is required.");
        }
        return id;
      },
    },
    newPrice: {
      validate: (value) => {
        const price = Number(value);
        if (!Number.isFinite(price) || price < 0 || price > 999999.99) {
          throw new Error("Proposed price must be between 0 and 999,999.99.");
        }
        return price;
      },
    },
  },
  // menu_items.price matches column-policy.ts's money denylist pattern; writable here
  // only because of its own REVIEWED_WRITE_EXCEPTIONS entry naming exactly "price_change".
  // No `execute` here (unlike a FreeActionDefinition): this is a proposal-backed
  // ActionDefinition, dispatched at confirm time through lib/ai/registry/executors.ts's
  // type -> executor map (commit 8), not through a def.execute field.
  writableColumns: ["price", "updated_at"],
};
