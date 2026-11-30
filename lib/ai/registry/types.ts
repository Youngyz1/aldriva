/**
 * lib/ai/registry/types.ts
 *
 * Shared shapes for the organizer-AI entity/action registry. Nothing in this
 * file is wired into the live tool dispatch yet (see lib/ai/organizer-tools.ts) —
 * this is pure scaffolding, ported entries land in later commits.
 */

import type { TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";

/** How a table's rows are tied back to the current organizer/tenant. */
export type ScopeKind = "direct" | "viaBusiness" | "viaWebsite" | "viaOwner";

export interface ScopeDefinition {
  kind: ScopeKind;
  /** The column on the target table that carries the scope value. */
  column: string;
  /**
   * For viaBusiness/viaWebsite only: the join table and the column on that
   * join table that actually holds the organizer/tenant id.
   */
  join?: {
    table: string;
    /** Column on the join table matching `column`'s value (its primary key, typically). */
    matchColumn: string;
    /** Column on the join table holding the resolved organizer/tenant id. */
    tenantColumn: string;
  };
}

export interface FieldDefinition<T = unknown> {
  /** Validates a raw value (from propose-time model args OR confirm-time stored parameters). */
  validate: (value: unknown, ctx: TenantToolContext) => Promise<T> | T;
}

export interface EntityDefinition {
  /** Tool name the model sees — never the table name. */
  toolName: string;
  table: string;
  scope: ScopeDefinition;
  /** Explicit column allowlist. Reads must never select "*". */
  safeColumns: readonly string[];
  /** Capability flag name required to offer this tool (see TenantBusinessCapabilities). */
  capability?: string;
  /**
   * Commit 16a: generic-read-only fields for the list_records/count_records/
   * sum_records/get_record tools (lib/ai/registry/generic-reads.ts). All
   * optional and additive — an entity ported before 16a (MENU_ITEMS_SEARCH_ENTITY's
   * own hand-written searchMenu consumer) never reads any of these.
   */
  /** Column used for a dateRange filter ("today", a date window). Omit if the entity has no meaningful date. */
  dateField?: string;
  /** Column sum_records may total. Omit to make sum_records refuse this entity outright. */
  sumField?: string;
  /** Subset of safeColumns usable as a `filters` key. An unlisted key is rejected, never silently ignored. */
  allowedFilterColumns?: readonly string[];
  /** Per-column allowed literal values for `filters`. A value outside this list is rejected. */
  allowedFilterValues?: Readonly<Record<string, readonly string[]>>;
  /** Minimum role required to read this entity. Omitted = ENTITY_ROLES_ALL (every chat member). */
  minimumRole?: readonly string[];
  /** Hard cap on rows list_records may return, independent of any requested limit. */
  rowCap?: number;
}

// TParams is constrained to `object` (not `Record<string, unknown>`) so that fixed-shape
// interfaces like `{ title: string; body: string }` — which have no index signature —
// satisfy it directly. The function-typed members below use method shorthand syntax
// (not arrow-function properties) deliberately: TypeScript checks method parameters
// bivariantly, which is what lets ActionDefinition<SpecificParams> be stored in a
// heterogeneous ActionDefinition<Record<string, unknown>>[] array without a variance error.
export interface ActionDefinition<TParams extends object = Record<string, unknown>> {
  type: string;
  /** Tool name the model/dispatcher sees (lib/ai/organizer-tools.ts's switch case) — used by the write-tool-gate-coverage test to derive the registry side of its set comparison. */
  toolName: string;
  table: string;
  scope: ScopeDefinition;
  capability?: string;
  minimumRole: readonly string[];
  /** Field allowlist — the executor payload is built from these keys only, never a raw spread. */
  fields: { [K in keyof TParams]: FieldDefinition<TParams[K]> };
  /**
   * Cross-field validation, run by resolveFields AFTER every individual field
   * validator has already passed. Exists because FieldDefinition.validate only ever
   * sees its own field's value — a rule spanning two fields (e.g. a percentage range
   * that depends on discountType AND discountValue together) cannot be expressed as a
   * single field's validator. Thrown errors are wrapped the same way a field
   * validator's would be: FieldValidationError("*", message) — field "*" marks it as a
   * whole-object rule rather than one specific field, but the owner-facing result is
   * identical (the generic "no longer valid, ask again" text; the real message is
   * logged server-side only, never shown).
   */
  validateAll?(params: TParams, ctx: TenantToolContext): Promise<void> | void;
  /**
   * Explicit allowlist of the DB columns this action's executor actually writes.
   * Checked by the schema-contract test against column-policy.ts's denylist — a
   * denylisted column may only appear here if it has its own REVIEWED_WRITE_EXCEPTIONS
   * entry naming this exact action type. Optional only because not every action writes
   * a plain column set (e.g. one that only inserts generated/derived values); omit
   * rather than leave stale once the executor's real writes are known.
   */
  writableColumns?: readonly string[];
  /** Builds a human-readable before/after preview shown on the proposal card. */
  buildPreview?(params: TParams, ctx: TenantToolContext): Promise<string> | string;
  /**
   * Re-checked at confirm time against live data; throws (SafeConfirmError) on mismatch.
   * rawParams is the UNRESOLVED stored proposal.parameters (before resolveFields) — only
   * needed by an action whose staleness check depends on a field resolveFields itself
   * never sees (e.g. store_hours_update's legacy-shape "hours" key, which predates the
   * current field schema and must never be re-added as a declared field).
   */
  checkStale?(params: TParams, ctx: TenantToolContext, rawParams: unknown): Promise<void> | void;
  /** Custom executor. Defaults to a plain column-write UPDATE scoped by `scope`. */
  execute?(params: TParams, ctx: TenantToolContext): Promise<Record<string, unknown>>;
  executionMode?: "admin" | "user_session";
}

/** Sibling of ActionDefinition for actions that execute immediately with no stored proposal. */
export interface FreeActionDefinition<TParams extends object = Record<string, unknown>> {
  type: string;
  /** Tool name the model/dispatcher sees — see ActionDefinition.toolName. */
  toolName: string;
  table: string;
  scope: ScopeDefinition;
  capability?: string;
  minimumRole: readonly string[];
  fields: { [K in keyof TParams]: FieldDefinition<TParams[K]> };
  /** See ActionDefinition.writableColumns — same contract, checked the same way. */
  writableColumns?: readonly string[];
  execute(params: TParams, ctx: TenantToolContext): Promise<Record<string, unknown>>;
}
