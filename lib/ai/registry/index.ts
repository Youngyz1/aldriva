/**
 * lib/ai/registry/index.ts
 *
 * Aggregates every ported EntityDefinition/ActionDefinition. ACTION_REGISTRY is read
 * live by confirmActionProposalAction (lib/actions/organizer-ai.ts) for every confirm
 * call; an entry here is dispatched to its executor only once also registered in
 * lib/ai/registry/executors.ts.
 */

import type { ActionDefinition, EntityDefinition, FreeActionDefinition } from "./types";
import { MENU_ITEMS_SEARCH_ENTITY } from "./entities/menu-items";
import { VEHICLES_READ_ENTITY } from "./entities/vehicles-read";
import { RENTAL_BOOKINGS_READ_ENTITY } from "./entities/rental-bookings-read";
import { ORDERS_READ_ENTITY } from "./entities/orders-read";
import { RESERVATIONS_READ_ENTITY } from "./entities/reservations-read";
import { SAVE_KNOWLEDGE_NOTE_ACTION } from "./actions/save-knowledge-note";
import { PRICE_CHANGE_ACTION } from "./actions/price-change";
import { STORE_HOURS_UPDATE_ACTION } from "./actions/store-hours-update";
import { PROMO_CODE_CREATE_ACTION } from "./actions/promo-code-create";
import { SET_MENU_ITEM_SOLD_OUT_ACTION } from "./actions/set-menu-item-sold-out";

export const ENTITY_REGISTRY: readonly EntityDefinition[] = [
  MENU_ITEMS_SEARCH_ENTITY,
  VEHICLES_READ_ENTITY,
  RENTAL_BOOKINGS_READ_ENTITY,
  ORDERS_READ_ENTITY,
  RESERVATIONS_READ_ENTITY,
];

/**
 * Each ActionDefinition<TParams> is defined with its own specific, strongly-typed
 * TParams (e.g. SaveKnowledgeNoteParams) so its field validators are type-checked
 * at the definition site. Storing differently-parameterized generics in one array
 * requires erasing that specific TParams down to the common Record<string, unknown>
 * shape here — a single, explicit, documented cast at the one point where
 * heterogeneous entries actually need to coexist, not a loss of type safety at
 * each definition site.
 */
function eraseActionParams<T extends object>(definition: ActionDefinition<T>): ActionDefinition {
  return definition as unknown as ActionDefinition;
}

export const ACTION_REGISTRY: readonly ActionDefinition[] = [
  eraseActionParams(SAVE_KNOWLEDGE_NOTE_ACTION),
  eraseActionParams(PRICE_CHANGE_ACTION),
  eraseActionParams(STORE_HOURS_UPDATE_ACTION),
  eraseActionParams(PROMO_CODE_CREATE_ACTION),
];

/**
 * Sibling of ACTION_REGISTRY for FreeActionDefinition entries (actions that
 * execute immediately, no stored proposal — currently just setMenuItemSoldOut).
 * Added for commit 14a's write-tool-gate-coverage test, which derives "every
 * registered write action's tool name" from ACTION_REGISTRY + FREE_ACTION_REGISTRY
 * and asserts it equals the dispatcher's own write-tool case set — so a future
 * free action only needs to be added here to be covered by that test.
 */
export const FREE_ACTION_REGISTRY: readonly FreeActionDefinition[] = [
  SET_MENU_ITEM_SOLD_OUT_ACTION as unknown as FreeActionDefinition,
];

export * from "./types";
export * from "./scope-resolver";
export * from "./column-policy";
export * from "./rpc-allowlist";
export * from "./resolve-fields";
export * from "./capability-gate";
export * from "./entities/menu-items";
export * from "./entities/vehicles-read";
export * from "./entities/rental-bookings-read";
export * from "./entities/orders-read";
export * from "./entities/reservations-read";
export * from "./generic-reads";
export * from "./actions/save-knowledge-note";
export * from "./actions/price-change";
export * from "./actions/store-hours-update";
export * from "./actions/promo-code-create";
export * from "./actions/set-menu-item-sold-out";
