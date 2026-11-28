/**
 * lib/ai/registry/capability-gate.ts
 *
 * Derives a registry entity's exposure from its own declared
 * EntityDefinition.capability instead of a hardcoded caps.<flag> check
 * duplicated at every call site that offers or executes its tool.
 *
 * Fails closed: an entity with no declared capability is always available
 * (nothing to gate on). An entity that declares one is available only when
 * that exact key on caps is the boolean `true` — an unknown capability name,
 * a missing key, or a non-boolean value (a stray `1`, `"true"`, etc.) all
 * resolve to false, never to a guess.
 */
import type { EntityDefinition } from "./types";
import type { TenantBusinessCapabilities } from "@/lib/ai/tools/tenant/tool-context";

export function isEntityAvailable(
  entity: EntityDefinition,
  caps: TenantBusinessCapabilities
): boolean {
  if (entity.capability === undefined) return true;
  const value = (caps as unknown as Record<string, unknown>)[entity.capability];
  return value === true;
}
