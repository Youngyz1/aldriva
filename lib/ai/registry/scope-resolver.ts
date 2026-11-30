/**
 * lib/ai/registry/scope-resolver.ts
 *
 * One central place that decides how a registry entry's rows are tied back
 * to the current tenant. Entries never pick their own scope column — they
 * declare a ScopeDefinition and this module turns it into a resolved filter.
 *
 * - direct: the table itself carries tenant_id/organizer_id.
 * - viaBusiness: table.business_id -> businesses.id, businesses.organizer_id = tenantId.
 * - viaWebsite: table.website_id -> tenant_websites.id, tenant_websites.tenant_id = tenantId.
 * - viaOwner: the table carries owner_id (a user id, not an organizer id) — resolution
 *   still requires an explicit ownership join supplied by the caller (see resolveScope),
 *   since "owner_id" alone never equals the organizer/tenant id.
 */

import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { ScopeDefinition } from "./types";

export interface ResolvedScope {
  /** The column to .eq() on the target table. */
  column: string;
  /** The value to .eq() it against. */
  value: string;
}

export class ScopeResolutionError extends Error {}

/**
 * Resolves a ScopeDefinition into a concrete { column, value } filter for the
 * target table, given the current tenant id. For viaBusiness/viaWebsite this
 * means an extra lookup query against the join table.
 */
export async function resolveScope(
  scope: ScopeDefinition,
  tenantId: string
): Promise<ResolvedScope> {
  switch (scope.kind) {
    case "direct":
      return { column: scope.column, value: tenantId };

    case "viaOwner":
      // owner_id is a user id, never the organizer/tenant id directly — callers using this
      // scope kind must resolve the specific owning business id themselves and pass it as
      // part of the entity's own params; this resolver only asserts the shape is declared
      // correctly (a join must still be present for any real ownership check).
      if (!scope.join) {
        throw new ScopeResolutionError(
          `viaOwner scope on column '${scope.column}' requires an explicit join definition`
        );
      }
      return resolveJoinedScope(scope, tenantId);

    case "viaBusiness":
    case "viaWebsite":
      if (!scope.join) {
        throw new ScopeResolutionError(
          `${scope.kind} scope on column '${scope.column}' requires a join definition`
        );
      }
      return resolveJoinedScope(scope, tenantId);

    default:
      throw new ScopeResolutionError(`Unknown scope kind: ${String((scope as ScopeDefinition).kind)}`);
  }
}

async function resolveJoinedScope(scope: ScopeDefinition, tenantId: string): Promise<ResolvedScope> {
  const join = scope.join;
  if (!join) {
    throw new ScopeResolutionError(`scope on column '${scope.column}' is missing its join definition`);
  }
  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from(join.table)
    .select(join.matchColumn)
    .eq(join.tenantColumn, tenantId);

  if (error) {
    throw new ScopeResolutionError(`join lookup against ${join.table} failed: ${error.message}`);
  }

  // join.matchColumn is a dynamic (non-literal) string, which collapses supabase-js's
  // inferred row type to GenericStringError — cast explicitly rather than widen the select.
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  const matchIds = rows.map((row) => row[join.matchColumn]);
  if (matchIds.length === 0) {
    // No rows owned by this tenant via the join table — the caller's own query will then
    // correctly return nothing, scoped by a value that can never match any real row.
    return { column: scope.column, value: "00000000-0000-0000-0000-000000000000" };
  }

  // Multiple joined ids (e.g. an organizer with several businesses) collapse to an IN-style
  // caller responsibility: this function returns the first for the common single-match case,
  // and resolveScopeIn below is the explicit multi-value variant for everything else.
  return { column: scope.column, value: String(matchIds[0]) };
}

export interface ResolvedScopeIn {
  column: string;
  values: string[];
}

/** Multi-value variant for viaBusiness/viaWebsite when the tenant owns several joined rows. */
export async function resolveScopeIn(
  scope: ScopeDefinition,
  tenantId: string
): Promise<ResolvedScopeIn> {
  if (scope.kind === "direct") {
    return { column: scope.column, values: [tenantId] };
  }
  if (!scope.join) {
    throw new ScopeResolutionError(`${scope.kind} scope on column '${scope.column}' requires a join definition`);
  }
  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from(scope.join.table)
    .select(scope.join.matchColumn)
    .eq(scope.join.tenantColumn, tenantId);

  if (error) {
    throw new ScopeResolutionError(`join lookup against ${scope.join.table} failed: ${error.message}`);
  }

  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  const matchIds = rows.map((row) => String(row[scope.join!.matchColumn]));
  return { column: scope.column, values: matchIds.length > 0 ? matchIds : ["00000000-0000-0000-0000-000000000000"] };
}
