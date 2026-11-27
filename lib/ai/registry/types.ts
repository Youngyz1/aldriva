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
}

// TParams is constrained to `object` (not `Record<string, unknown>`) so that fixed-shape
// interfaces like `{ title: string; body: string }` — which have no index signature —
// satisfy it directly. The function-typed members below use method shorthand syntax
// (not arrow-function properties) deliberately: TypeScript checks method parameters
// bivariantly, which is what lets ActionDefinition<SpecificParams> be stored in a
// heterogeneous ActionDefinition<Record<string, unknown>>[] array without a variance error.
export interface ActionDefinition<TParams extends object = Record<string, unknown>> {
  type: string;
  table: string;
  scope: ScopeDefinition;
  capability?: string;
  minimumRole: readonly string[];
  /** Field allowlist — the executor payload is built from these keys only, never a raw spread. */
  fields: { [K in keyof TParams]: FieldDefinition<TParams[K]> };
  /** Builds a human-readable before/after preview shown on the proposal card. */
  buildPreview?(params: TParams, ctx: TenantToolContext): Promise<string> | string;
  /** Re-checked at confirm time against live data; throws (SafeConfirmError) on mismatch. */
  checkStale?(params: TParams, ctx: TenantToolContext): Promise<void> | void;
  /** Custom executor. Defaults to a plain column-write UPDATE scoped by `scope`. */
  execute?(params: TParams, ctx: TenantToolContext): Promise<Record<string, unknown>>;
  executionMode?: "admin" | "user_session";
}

/** Sibling of ActionDefinition for actions that execute immediately with no stored proposal. */
export interface FreeActionDefinition<TParams extends object = Record<string, unknown>> {
  type: string;
  table: string;
  scope: ScopeDefinition;
  capability?: string;
  minimumRole: readonly string[];
  fields: { [K in keyof TParams]: FieldDefinition<TParams[K]> };
  execute(params: TParams, ctx: TenantToolContext): Promise<Record<string, unknown>>;
}
