/**
 * lib/ai/registry/executors.ts
 *
 * The single type -> executor lookup confirmActionProposalAction (lib/actions/organizer-ai.ts)
 * uses for every registry-ported action, instead of a hardcoded if/else chain growing one
 * branch per port. Server-only (executors take a live Supabase admin client) and NOT
 * re-exported from lib/ai/registry/index.ts, so the registry barrel (types, resolveFields,
 * capability-gate — anything that wants to stay import-light) never pulls a live admin client
 * in as a side effect. Import this file directly where needed, same convention as the
 * individual executor modules it aggregates.
 *
 * Registering a new type here is the only step a port needs to be dispatched by confirm —
 * an action present in ACTION_REGISTRY but absent here still fails closed (see
 * confirmActionProposalAction: "Registry action type has no wired executor").
 */
import "server-only";
import type { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";
import { executeSaveKnowledgeNote } from "./actions/save-knowledge-note-executor";
import { executePriceChange } from "./actions/price-change-executor";
import { executeStoreHoursUpdate } from "./actions/store-hours-update-executor";
import { executePromoCodeCreate } from "./actions/promo-code-create-executor";

export type RegistryExecutor = (
  admin: ReturnType<typeof createSupabaseAdmin>,
  ctx: TenantToolContext,
  params: Record<string, unknown>
) => Promise<Record<string, unknown>>;

const EXECUTORS: Readonly<Record<string, RegistryExecutor>> = {
  save_knowledge_note: executeSaveKnowledgeNote as unknown as RegistryExecutor,
  price_change: executePriceChange as unknown as RegistryExecutor,
  store_hours_update: executeStoreHoursUpdate as unknown as RegistryExecutor,
  promo_code_create: executePromoCodeCreate as unknown as RegistryExecutor,
};

export function getRegistryExecutor(type: string): RegistryExecutor | undefined {
  return EXECUTORS[type];
}
