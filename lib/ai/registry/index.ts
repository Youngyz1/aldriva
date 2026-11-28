/**
 * lib/ai/registry/index.ts
 *
 * Aggregates every ported EntityDefinition/ActionDefinition. ACTION_REGISTRY is read
 * live by confirmActionProposalAction (lib/actions/organizer-ai.ts) for every confirm
 * call; an entry here is dispatched to its executor only once also registered in
 * lib/ai/registry/executors.ts.
 */

import type { ActionDefinition, EntityDefinition } from "./types";
import { MENU_ITEMS_SEARCH_ENTITY } from "./entities/menu-items";
import { SAVE_KNOWLEDGE_NOTE_ACTION } from "./actions/save-knowledge-note";
import { PRICE_CHANGE_ACTION } from "./actions/price-change";
import { STORE_HOURS_UPDATE_ACTION } from "./actions/store-hours-update";
import { PROMO_CODE_CREATE_ACTION } from "./actions/promo-code-create";

export const ENTITY_REGISTRY: readonly EntityDefinition[] = [MENU_ITEMS_SEARCH_ENTITY];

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

export * from "./types";
export * from "./scope-resolver";
export * from "./column-policy";
export * from "./rpc-allowlist";
export * from "./resolve-fields";
export * from "./capability-gate";
export * from "./entities/menu-items";
export * from "./actions/save-knowledge-note";
export * from "./actions/price-change";
export * from "./actions/store-hours-update";
export * from "./actions/promo-code-create";
