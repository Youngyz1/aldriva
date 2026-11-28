/**
 * lib/ai/registry/capability-gate.ts
 *
 * Derives a registry entry's exposure from its own declared `capability`
 * field instead of a hardcoded caps.<flag> check duplicated at every call
 * site that offers or executes its tool. Takes the minimal shape
 * `{ capability?: string }` (not the full EntityDefinition/ActionDefinition/
 * FreeActionDefinition type) so it works for every registry entry kind —
 * read entities, proposal-backed actions, and free actions alike — without
 * a union or overload per entry kind.
 *
 * Fails closed: an entry with no declared capability is always available
 * (nothing to gate on). An entry that declares one is available only when
 * that exact key on caps is the boolean `true` — an unknown capability name,
 * a missing key, or a non-boolean value (a stray `1`, `"true"`, etc.) all
 * resolve to false, never to a guess.
 */
import type { TenantBusinessCapabilities } from "@/lib/ai/tools/tenant/tool-context";

export function isEntityAvailable(
  entity: { capability?: string },
  caps: TenantBusinessCapabilities
): boolean {
  if (entity.capability === undefined) return true;
  const value = (caps as unknown as Record<string, unknown>)[entity.capability];
  return value === true;
}
