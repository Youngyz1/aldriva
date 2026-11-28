/**
 * lib/ai/registry/index.ts
 *
 * Aggregates every ported EntityDefinition/ActionDefinition. Empty until a
 * commit actually ports a tool/action onto the registry — nothing reads
 * from these arrays today (see organizer-tools.ts), so adding an entry here
 * has no effect on the live tool dispatch until that entry is also wired in.
 */

import type { ActionDefinition, EntityDefinition } from "./types";
import { MENU_ITEMS_SEARCH_ENTITY } from "./entities/menu-items";
import { SAVE_KNOWLEDGE_NOTE_ACTION } from "./actions/save-knowledge-note";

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

export const ACTION_REGISTRY: readonly ActionDefinition[] = [eraseActionParams(SAVE_KNOWLEDGE_NOTE_ACTION)];

export * from "./types";
export * from "./scope-resolver";
export * from "./column-policy";
export * from "./rpc-allowlist";
export * from "./resolve-fields";
export * from "./capability-gate";
export * from "./entities/menu-items";
export * from "./actions/save-knowledge-note";
