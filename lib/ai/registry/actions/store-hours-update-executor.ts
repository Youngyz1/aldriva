/**
 * lib/ai/registry/actions/store-hours-update-executor.ts
 *
 * The merge + saveOperationalHoursWithClient step for store_hours_update, moved
 * verbatim from lib/actions/organizer-ai.ts's old branch. Staleness has already been
 * checked (lib/ai/registry/actions/store-hours-update-stale.ts) by the time this runs,
 * so this independently re-fetches current live hours (by design — see that file's
 * header) only to merge the changed days on top, never to re-validate them.
 */
import "server-only";
import type { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";
import { normalizeContent, normalizeHours, type ContentHours } from "@/lib/website-content";
import { HOURS_DAY_KEYS } from "@/lib/ai/organizer-hours-intent";
import { saveOperationalHoursWithClient } from "@/lib/operational-settings";
import { SafeConfirmError } from "@/lib/ai/registry/safe-confirm-error";
import type { StoreHoursUpdateParams } from "./store-hours-update";

export async function executeStoreHoursUpdate(
  admin: ReturnType<typeof createSupabaseAdmin>,
  ctx: TenantToolContext,
  params: StoreHoursUpdateParams
): Promise<Record<string, unknown>> {
  const { data: website } = await admin
    .from("tenant_websites")
    .select("id")
    .eq("tenant_id", ctx.tenantId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!website) {
    throw new SafeConfirmError("no_website", "Create your website first to set opening hours.");
  }
  const websiteId = (website as { id: string }).id;
  const { data: liveRow } = await admin
    .from("website_content")
    .select("content")
    .eq("website_id", websiteId)
    .maybeSingle();
  const liveDoc = normalizeContent(
    ((liveRow as { content?: unknown } | null)?.content ?? {}) as Record<string, unknown>
  );
  const currentHours = normalizeHours(liveDoc.hours) ?? null;

  // Merge: start from current live hours, overlay changed days and tag. today_tag is
  // never touched unless changedTodayTag is present — it already carries through from
  // currentHours via the spread below, which is what "the AI never changes today_tag on
  // its own" actually relies on.
  const merged: ContentHours = {
    ...((currentHours || {}) as ContentHours),
  };
  for (const day of HOURS_DAY_KEYS) {
    if (day in params.changedHours) {
      (merged as Record<string, unknown>)[day] = params.changedHours[day];
    }
  }
  if (params.changedTodayTag) {
    merged.today_tag = params.changedTodayTag.to;
  }

  const result = await saveOperationalHoursWithClient({ organizerId: ctx.tenantId, hours: merged }, admin);
  if (!result.success) {
    if (result.code === "validation_error") {
      throw new SafeConfirmError("validation_error", "Opening hours are invalid.");
    }
    if (result.code === "not_found") {
      throw new SafeConfirmError("no_website", "Create your website first to set opening hours.");
    }
    throw new Error("Failed to save opening hours.");
  }

  return {
    hoursSummary: typeof params.summary === "string" ? params.summary : null,
    hoursSource: result.data.hoursSource,
    hasDraftHours: result.data.hasDraftHours,
  };
}
