/**
 * lib/ai/registry/actions/store-hours-update.ts
 *
 * ActionDefinition for store_hours_update. Field validators are non-rejecting
 * pass-throughs/defaults (never throw) — today's confirm code has no explicit
 * per-field validation here, only staleness checks against live data, and this port
 * must not add a new rejection path through resolveFields. The legacy-shape refusal
 * ("hours" key with no "changedHours") and the day-by-day / today_tag staleness
 * comparison both move into checkStale, which receives the UNRESOLVED
 * proposal.parameters (rawParams) specifically to see the legacy "hours" key —
 * resolveFields itself never surfaces it, since it isn't (and must never become) a
 * declared field.
 */
import { ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";
import type { ActionDefinition } from "../types";
import { checkStoreHoursStale } from "./store-hours-update-stale";

export interface StoreHoursUpdateParams {
  changedHours: Record<string, unknown>;
  previousHoursSnapshot: Record<string, unknown> | null;
  changedTodayTag: { from: string | null; to: string } | null;
  summary?: string;
}

export const STORE_HOURS_UPDATE_ACTION: ActionDefinition<StoreHoursUpdateParams> = {
  type: "store_hours_update",
  toolName: "proposeStoreHours",
  table: "tenant_websites",
  scope: { kind: "direct", column: "tenant_id" },
  minimumRole: ENTITY_ROLES_MANAGE,
  fields: {
    changedHours: { validate: (value) => (value || {}) as Record<string, unknown> },
    previousHoursSnapshot: { validate: (value) => (value ?? null) as Record<string, unknown> | null },
    changedTodayTag: {
      validate: (value) => (value ?? null) as { from: string | null; to: string } | null,
    },
    summary: { validate: (value) => (typeof value === "string" ? value : undefined) },
  },
  // Writes website_content.content (a jsonb document), via saveOperationalHoursWithClient
  // — not a plain column-write this registry's writableColumns contract models well, so
  // it is intentionally omitted here rather than left misleadingly narrow.
  checkStale: (params, ctx, rawParams) => checkStoreHoursStale(params, ctx, rawParams),
};
