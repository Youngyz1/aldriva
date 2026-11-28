/**
 * lib/ai/registry/actions/store-hours-update-stale.ts
 *
 * store_hours_update's checkStale: the legacy-shape refusal plus the day-by-day and
 * today_tag staleness comparison against live hours, moved verbatim from
 * lib/actions/organizer-ai.ts's old store_hours_update branch — same SafeConfirmError
 * codes and messages. Re-fetches the website/content row independently of the
 * executor's own fetch (lib/ai/registry/actions/store-hours-update-executor.ts) by
 * design: this function only validates, it never merges or writes.
 */
import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";
import { normalizeContent, normalizeHours } from "@/lib/website-content";
import { HOURS_DAY_KEYS } from "@/lib/ai/organizer-hours-intent";
import { SafeConfirmError } from "@/lib/ai/registry/safe-confirm-error";
import type { StoreHoursUpdateParams } from "./store-hours-update";

export async function checkStoreHoursStale(
  params: StoreHoursUpdateParams,
  ctx: TenantToolContext,
  rawParams: unknown
): Promise<void> {
  const raw = (rawParams && typeof rawParams === "object" ? rawParams : {}) as Record<string, unknown>;
  if (raw.hours && !raw.changedHours) {
    // Legacy proposals: reject to be safe (stale risk).
    throw new SafeConfirmError(
      "stale_hours",
      "This proposal uses an older format and cannot be confirmed safely. Please request a new hours change proposal."
    );
  }

  const admin = createSupabaseAdmin();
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

  // Stale check: for each changed day, current must equal snapshot
  for (const day of HOURS_DAY_KEYS) {
    if (!(day in params.changedHours)) continue;
    const cur = (currentHours as Record<string, unknown> | null)?.[day] ?? null;
    const snap = (params.previousHoursSnapshot as Record<string, unknown> | null)?.[day] ?? null;
    if (JSON.stringify(cur) !== JSON.stringify(snap)) {
      throw new SafeConfirmError(
        "stale_hours",
        `Hours changed since this proposal was created (conflict on ${day.toUpperCase()}). Please review current hours and request a new change.`
      );
    }
  }
  if (params.changedTodayTag) {
    const curTag =
      typeof (currentHours as Record<string, unknown> | null)?.today_tag === "string"
        ? ((currentHours as Record<string, unknown>).today_tag as string).trim()
        : null;
    const snapTag = params.changedTodayTag.from;
    if ((curTag || null) !== (snapTag || null)) {
      throw new SafeConfirmError(
        "stale_hours",
        "Hours changed since this proposal was created (today tag conflict). Please review current hours and request a new change."
      );
    }
  }
}
