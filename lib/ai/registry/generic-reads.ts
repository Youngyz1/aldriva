import "server-only";
/**
 * lib/ai/registry/generic-reads.ts
 *
 * Commit 16a: the four generic, registry-driven read tools
 * (list_records, count_records, sum_records, get_record) that replace
 * "one hand-written read tool per business type" going forward. Existing
 * hand-written tools (searchMenu, listVehicles, listRecentOrders, …) are
 * untouched — this is additive.
 *
 * Every query is built from an EntityDefinition (lib/ai/registry/types.ts):
 * - The tenant/org id is NEVER read from the model's args — only from
 *   ctx.tenantId via resolveScope (lib/ai/registry/scope-resolver.ts).
 * - `filters` keys and values are validated against the entity's
 *   allowedFilterColumns/allowedFilterValues before anything reaches a
 *   query builder call — an unknown key or value is rejected outright.
 * - `.select()` is always built from entity.safeColumns (or, for
 *   sum_records, entity.sumField alone) — never "*".
 * - list_records is always capped at entity.rowCap server-side,
 *   regardless of any requested limit.
 * - count_records uses Postgres's own exact row count ({count:"exact",
 *   head:true}) — a true SQL-computed number, never JS-counted off a
 *   capped page.
 * - sum_records sums entity.sumField in JS over the full filtered set
 *   (same pattern getRevenueSummary already uses), capped at a 10,000-row
 *   safety ceiling; hitting that ceiling sets truncated:true rather than
 *   silently returning a wrong total.
 *
 * Deliberately does NOT import loadOrganizerCapabilities from
 * organizer-tools.ts (which itself imports FROM this registry) — that
 * would be a circular import. The caller (organizer-tools.ts's
 * executeOrganizerTool, which already resolves caps once per turn) passes
 * the resolved TenantBusinessCapabilities in directly.
 */

import { createSupabaseAdmin } from "@/lib/supabase-admin";
import {
  TenantToolContext,
  TenantBusinessCapabilities,
  requireToolContext,
} from "@/lib/ai/tools/tenant/tool-context";
import { ENTITY_ROLES_ALL } from "@/lib/entity-auth";
import type { EntityDefinition } from "./types";
import { resolveScopeIn } from "./scope-resolver";
import { isEntityAvailable } from "./capability-gate";
import { MENU_ITEMS_SEARCH_ENTITY } from "./entities/menu-items";
import { VEHICLES_READ_ENTITY } from "./entities/vehicles-read";
import { RENTAL_BOOKINGS_READ_ENTITY } from "./entities/rental-bookings-read";
import { ORDERS_READ_ENTITY } from "./entities/orders-read";
import { RESERVATIONS_READ_ENTITY } from "./entities/reservations-read";

/**
 * Keyed by the identifier the model passes as `entity` — intentionally
 * distinct from each EntityDefinition's own `toolName` (which names the
 * hand-written tool it already serves, e.g. "searchMenu" for
 * MENU_ITEMS_SEARCH_ENTITY). menu_items_read reuses that exact object;
 * it is not duplicated.
 */
export const GENERIC_READ_ENTITIES: Readonly<Record<string, EntityDefinition>> = {
  vehicles_read: VEHICLES_READ_ENTITY,
  rental_bookings_read: RENTAL_BOOKINGS_READ_ENTITY,
  menu_items_read: MENU_ITEMS_SEARCH_ENTITY,
  orders_read: ORDERS_READ_ENTITY,
  reservations_read: RESERVATIONS_READ_ENTITY,
};

const DEFAULT_ROW_CAP = 50;
/** sum_records' safety ceiling (commit 16a decision 3). */
export const SUM_ROW_CEILING = 10000;
/**
 * Commit 16d: supabase/config.toml's `max_rows = 1000` -- PostgREST's own
 * hard cap on any single response, independent of any `.limit()` a query
 * requests above it. sum_records uses this to flag truncation whenever a
 * response reaches this many rows, since that is the point past which
 * "is this the true total?" can no longer be answered from one request.
 */
export const SUPABASE_EFFECTIVE_ROW_CAP = 1000;

/** Thrown for every validation failure in this module — caught the same way as any other tool error (organizer-tools.ts wraps tool execution in its own try/catch). */
export class GenericReadError extends Error {}

interface DateRangeArg {
  from?: string;
  to?: string;
}

function resolveEntity(entityKey: unknown): EntityDefinition {
  if (typeof entityKey !== "string" || !Object.hasOwn(GENERIC_READ_ENTITIES, entityKey)) {
    throw new GenericReadError(`Unknown entity: ${String(entityKey)}`);
  }
  return GENERIC_READ_ENTITIES[entityKey];
}

function assertCapability(entity: EntityDefinition, caps: TenantBusinessCapabilities): void {
  if (!isEntityAvailable(entity, caps)) {
    throw new GenericReadError(`This business does not have the capability required to read "${entity.toolName}".`);
  }
}

function assertRole(entity: EntityDefinition, ctx: TenantToolContext): void {
  const allowedRoles = entity.minimumRole ?? ENTITY_ROLES_ALL;
  if (!allowedRoles.includes(ctx.role)) {
    throw new GenericReadError(
      `Access denied: reading "${entity.toolName}" requires one of these roles: ${allowedRoles.join(", ")}.`
    );
  }
}

function validateFilters(entity: EntityDefinition, filters: unknown): Record<string, string> {
  if (filters === undefined || filters === null) return {};
  if (typeof filters !== "object" || Array.isArray(filters)) {
    throw new GenericReadError("filters must be a plain object of column name to value.");
  }
  const allowedColumns = entity.allowedFilterColumns ?? [];
  const out: Record<string, string> = {};
  for (const [key, rawValue] of Object.entries(filters as Record<string, unknown>)) {
    if (!allowedColumns.includes(key)) {
      throw new GenericReadError(`Unknown or disallowed filter column: "${key}".`);
    }
    const value = String(rawValue);
    const allowedValues = entity.allowedFilterValues?.[key];
    if (allowedValues && !allowedValues.includes(value)) {
      throw new GenericReadError(`Invalid value "${value}" for filter column "${key}".`);
    }
    out[key] = value;
  }
  return out;
}

function validateDateRange(entity: EntityDefinition, dateRange: unknown): DateRangeArg | null {
  if (dateRange === undefined || dateRange === null) return null;
  if (typeof dateRange !== "object" || Array.isArray(dateRange)) {
    throw new GenericReadError("dateRange must be an object with an optional from/to.");
  }
  if (!entity.dateField) {
    throw new GenericReadError(`Entity "${entity.toolName}" has no date field — dateRange is not supported.`);
  }
  const { from, to } = dateRange as DateRangeArg;
  if (from !== undefined && typeof from !== "string") {
    throw new GenericReadError("dateRange.from must be a string.");
  }
  if (to !== undefined && typeof to !== "string") {
    throw new GenericReadError("dateRange.to must be a string.");
  }
  return { from, to };
}

/**
 * Resolves the tenant scope ahead of building any query. Kept separate
 * from the actual query-builder construction (below) because returning a
 * Postgrest query builder (a thenable with further chain methods) through
 * an async function's own return collapses its type to an already-resolved
 * response — the builder must be constructed synchronously, after this
 * resolves, not inside it.
 *
 * Every entity registered for 16a uses ScopeKind "direct" (the table
 * itself carries organizer_id) — resolveScope already handles the
 * indirect kinds generically for when a future entity needs one; nothing
 * here is direct-only by assumption.
 */
async function resolveEntityScope(entity: EntityDefinition, tenantId: string) {
  const admin = createSupabaseAdmin();
  const resolved = await resolveScopeIn(entity.scope, tenantId);
  return { admin, resolved };
}

function applyScopeFilter(
  query: any,
  resolved: { column: string; values: string[] }
): any {
  if (resolved.values.length === 1) {
    return query.eq(resolved.column, resolved.values[0]);
  }
  return query.in(resolved.column, resolved.values);
}

/** `query`/return type is `any` deliberately — the real Postgrest query-builder
 * generic is too wide to name usefully here, and every caller immediately
 * re-narrows it by awaiting a `{data, error}`/`{count, error}` shape. */
function applyFiltersAndDateRange(
  query: any,
  entity: EntityDefinition,
  filters: Record<string, string>,
  dateRange: DateRangeArg | null
): any {
  let q = query;
  for (const [col, val] of Object.entries(filters)) {
    q = q.eq(col, val);
  }
  if (dateRange && entity.dateField) {
    if (dateRange.from) q = q.gte(entity.dateField, dateRange.from);
    if (dateRange.to) q = q.lte(entity.dateField, dateRange.to);
  }
  return q;
}

export async function listRecords(
  ctx: TenantToolContext,
  caps: TenantBusinessCapabilities,
  args: { entity?: string; filters?: unknown; dateRange?: unknown; limit?: number }
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "list_records", args);
  const entity = resolveEntity(args.entity);
  assertCapability(entity, caps);
  assertRole(entity, ctx);
  const filters = validateFilters(entity, args.filters);
  const dateRange = validateDateRange(entity, args.dateRange);

  const cap = entity.rowCap ?? DEFAULT_ROW_CAP;
  const requested = Number(args.limit);
  const limit = Math.min(Number.isFinite(requested) && requested > 0 ? requested : cap, cap);

  const { admin, resolved } = await resolveEntityScope(entity, tenantId);
  let query = applyScopeFilter(admin.from(entity.table).select(entity.safeColumns.join(", ")), resolved);
  query = applyFiltersAndDateRange(query, entity, filters, dateRange);
  const { data, error } = await query.limit(limit);
  if (error) throw new Error(`Failed to list ${entity.toolName}: ${error.message}`);

  return { entity: args.entity, rows: data || [], rowCount: (data || []).length, rowCap: cap };
}

export async function countRecords(
  ctx: TenantToolContext,
  caps: TenantBusinessCapabilities,
  args: { entity?: string; filters?: unknown; dateRange?: unknown }
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "count_records", args);
  const entity = resolveEntity(args.entity);
  assertCapability(entity, caps);
  assertRole(entity, ctx);
  const filters = validateFilters(entity, args.filters);
  const dateRange = validateDateRange(entity, args.dateRange);

  const { admin, resolved } = await resolveEntityScope(entity, tenantId);
  let query = applyScopeFilter(
    admin.from(entity.table).select("id", { count: "exact", head: true }),
    resolved
  );
  query = applyFiltersAndDateRange(query, entity, filters, dateRange);
  const { count, error } = await query;
  if (error) throw new Error(`Failed to count ${entity.toolName}: ${error.message}`);

  return { entity: args.entity, count: count ?? 0 };
}

export async function sumRecords(
  ctx: TenantToolContext,
  caps: TenantBusinessCapabilities,
  args: { entity?: string; filters?: unknown; dateRange?: unknown }
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "sum_records", args);
  const entity = resolveEntity(args.entity);
  assertCapability(entity, caps);
  assertRole(entity, ctx);
  if (!entity.sumField) {
    throw new GenericReadError(`Entity "${entity.toolName}" has no summable field.`);
  }
  const filters = validateFilters(entity, args.filters);
  const dateRange = validateDateRange(entity, args.dateRange);

  const { admin, resolved } = await resolveEntityScope(entity, tenantId);
  let query = applyScopeFilter(admin.from(entity.table).select(entity.sumField), resolved);
  query = applyFiltersAndDateRange(query, entity, filters, dateRange);
  const { data, error } = await query.limit(SUM_ROW_CEILING + 1);
  if (error) throw new Error(`Failed to sum ${entity.toolName}: ${error.message}`);

  // entity.sumField is a dynamic (non-literal) string passed to .select(), which
  // collapses supabase-js's inferred row type to GenericStringError — same cast
  // precedent as scope-resolver.ts's resolveJoinedScope for the same reason.
  const rows = (data || []) as unknown as Array<Record<string, unknown>>;
  // Commit 16d: supabase/config.toml sets `max_rows = 1000` -- PostgREST
  // itself silently caps ANY single response at this many rows, regardless
  // of the `.limit(SUM_ROW_CEILING + 1)` requested above it. That means a
  // response landing exactly at SUPABASE_EFFECTIVE_ROW_CAP rows is
  // ambiguous: it could be the true, complete count, or there could be
  // thousands more rows PostgREST silently never returned at all. Flagging
  // truncated:true whenever that cap is reached -- not only when the
  // nominal SUM_ROW_CEILING is -- means this can never silently under-report
  // a total it has no way to verify is complete.
  const hitSupabaseEffectiveCap = rows.length >= SUPABASE_EFFECTIVE_ROW_CAP;
  const hitOwnCeiling = rows.length > SUM_ROW_CEILING;
  const truncated = hitOwnCeiling || hitSupabaseEffectiveCap;
  const counted = hitOwnCeiling ? rows.slice(0, SUM_ROW_CEILING) : rows;
  const sum = counted.reduce((acc, row) => acc + (Number(row[entity.sumField as string]) || 0), 0);

  return { entity: args.entity, sum, rowsSummed: counted.length, truncated };
}

export async function getRecord(
  ctx: TenantToolContext,
  caps: TenantBusinessCapabilities,
  args: { entity?: string; id?: string }
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "get_record", args);
  const entity = resolveEntity(args.entity);
  assertCapability(entity, caps);
  assertRole(entity, ctx);
  if (!args.id || typeof args.id !== "string") {
    throw new GenericReadError("id is required.");
  }

  const { admin, resolved } = await resolveEntityScope(entity, tenantId);
  const query = applyScopeFilter(
    admin.from(entity.table).select(entity.safeColumns.join(", ")),
    resolved
  );
  const { data, error } = await query.eq("id", args.id).maybeSingle();
  if (error) throw new Error(`Failed to get ${entity.toolName}: ${error.message}`);

  return { entity: args.entity, row: data || null };
}
