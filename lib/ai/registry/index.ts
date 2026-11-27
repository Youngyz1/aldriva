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

export const ENTITY_REGISTRY: readonly EntityDefinition[] = [MENU_ITEMS_SEARCH_ENTITY];
export const ACTION_REGISTRY: readonly ActionDefinition[] = [];

export * from "./types";
export * from "./scope-resolver";
export * from "./column-policy";
export * from "./rpc-allowlist";
export * from "./entities/menu-items";
