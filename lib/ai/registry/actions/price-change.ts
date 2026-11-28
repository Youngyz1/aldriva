/**
 * lib/ai/registry/actions/price-change.ts
 *
 * ActionDefinition for price_change (menu_items only -- product prices are
 * Stripe-managed and always refused, see the executor). The itemType/itemId field
 * validators are intentionally non-rejecting pass-throughs: today's code has no
 * explicit runtime check on these beyond the TS type, and any non-"menu_item" value
 * already falls into the product/refusal branch -- this port must not add a new
 * rejection path. newPrice.validate is the one real rule (0-999,999.99), moved here
 * unchanged from proposePriceChange so propose and confirm share exactly one copy.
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
  table: "menu_items",
  scope: { kind: "direct", column: "organizer_id" },
  minimumRole: ENTITY_ROLES_MANAGE,
  fields: {
    itemType: {
      validate: (value) => String(value ?? "") as "menu_item" | "product",
    },
    itemId: { validate: (value) => String(value ?? "") },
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
