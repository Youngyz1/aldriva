/**
 * lib/operational-hours.ts
 *
 * Testable persistence core for the organizer Settings opening-hours save,
 * split out of lib/operational-settings.ts so the agent-write scan
 * (lib/security/__tests__/no-autonomous-production-actions.test.cjs) can cover
 * exactly the function the AI confirm path calls (store_hours_update, via
 * lib/actions/organizer-ai.ts) without also pulling in saveSiteTimezoneWithClient
 * — a human-only Settings action that writes tenant_websites and is never
 * reachable from that path. No "use server", no next/* imports, no auth — auth
 * and revalidation live in the thin wrappers in lib/actions/website-content.ts.
 * The admin client is injected, so behavior tests run against an in-memory mock
 * instead of a database.
 *
 * Canonical hours source is website_content.content.hours (shared with the
 * website builder). A save writes the hours key into BOTH the live document
 * (what the website footer, dashboard, order scheduling, and reservations
 * read) and the existing draft document (what the builder reads,
 * draft-first) — merging ONLY the hours key so unrelated unpublished draft
 * edits are never clobbered. The draft UPDATE fires the version trigger
 * (migration_168), so a builder open elsewhere gets STALE_DRAFT and reloads
 * instead of silently overwriting the change.
 *
 * Settings NEVER creates a draft row: publish_content_draft replaces the
 * whole live document with the draft, so a minimal hours-only draft would
 * wipe the live site on publish. Hours saved in Settings are already live;
 * the builder Publish button says so when there is nothing to publish.
 */

import type { OrderSubmitClient } from "@/lib/order-submit";
import {
  normalizeContent,
  normalizeHours,
  type ContentDoc,
  type ContentHours,
} from "@/lib/website-content";

/**
 * Structurally identical to lib/operational-settings.ts's OperationalResult —
 * duplicated rather than imported to keep this module free of any dependency
 * on operational-settings.ts (which re-exports from here); a type-only alias
 * has no runtime cost and TypeScript's structural typing makes the two
 * interchangeable for callers.
 */
export type OperationalResult<T> =
  | { success: true; data: T }
  | { success: false; code: string; error: string };

export interface SaveOperationalHoursInput {
  organizerId: string;
  /** Whole-week hours object (same shape as the builder control). Null clears. */
  hours: unknown;
}

function readHours(doc: unknown): ContentHours | null {
  return normalizeHours(normalizeContent((doc ?? {}) as Record<string, unknown>).hours) ?? null;
}

function applyHours(doc: ContentDoc, hours: ContentHours | null): ContentDoc {
  const next = { ...(doc as Record<string, unknown>) } as ContentDoc & Record<string, unknown>;
  if (hours === null) {
    delete next.hours;
  } else {
    next.hours = hours;
  }
  return next;
}

function sameHours(a: ContentHours | null, b: ContentHours | null): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * Testable core of the Settings hours save: merges the hours key into the
 * live document (creating the minimal hours-only doc when no live row
 * exists) and into the existing draft row when one exists. Then READS BACK
 * the live row and refuses success unless the saved value is actually there.
 */
export async function saveOperationalHoursWithClient(
  input: SaveOperationalHoursInput,
  admin: OrderSubmitClient
): Promise<OperationalResult<{ hoursSource: "live"; hasDraftHours: boolean }>> {
  const hours = input.hours == null ? null : normalizeHours(input.hours) ?? null;
  if (input.hours != null && hours === null) {
    return { success: false, code: "validation_error", error: "Opening hours are invalid." };
  }

  try {
    const { data: website } = await admin
      .from("tenant_websites")
      .select("id")
      .eq("tenant_id", input.organizerId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (!website) {
      return { success: false, code: "not_found", error: "Create your website first to set opening hours." };
    }
    const websiteId = (website as { id: string }).id;

    const { data: liveRow } = await admin
      .from("website_content")
      .select("content")
      .eq("website_id", websiteId)
      .maybeSingle();
    const liveDoc = applyHours(
      normalizeContent(((liveRow as { content?: unknown } | null)?.content ?? {}) as Record<string, unknown>) as ContentDoc,
      hours
    );
    if (liveRow) {
      const { error } = (await admin
        .from("website_content")
        .update({ content: liveDoc })
        .eq("website_id", websiteId)) as { error: unknown };
      if (error) {
        return { success: false, code: "db_error", error: "Failed to save opening hours." };
      }
    } else {
      const { error } = (await admin
        .from("website_content")
        .insert({ website_id: websiteId, content: liveDoc })) as { error: unknown };
      if (error) {
        return { success: false, code: "db_error", error: "Failed to save opening hours." };
      }
    }

    // Merge into the existing draft only (hours key). Never create a draft:
    // publish replaces the whole live document, so a minimal hours-only
    // draft would wipe the live site. The version trigger bumps the draft
    // version, so an open builder reloads (STALE_DRAFT) instead of
    // overwriting this change on its next autosave.
    let hasDraftHours = false;
    const { data: draftRow } = await admin
      .from("website_content_drafts")
      .select("content")
      .eq("website_id", websiteId)
      .maybeSingle();
    if (draftRow) {
      const draftDoc = applyHours(
        normalizeContent(((draftRow as { content?: unknown }).content ?? {}) as Record<string, unknown>) as ContentDoc,
        hours
      );
      const { error } = (await admin
        .from("website_content_drafts")
        .update({ content: draftDoc })
        .eq("website_id", websiteId)) as { error: unknown };
      if (error) {
        return {
          success: false,
          code: "db_error",
          error: "Hours saved live, but the builder draft could not be synced. Reload the builder.",
        };
      }
      hasDraftHours = true;
    }

    // Verify-after-write: success is reported ONLY when the saved value can
    // actually be read back from the live row.
    const { data: verifyRow, error: verifyError } = await admin
      .from("website_content")
      .select("content")
      .eq("website_id", websiteId)
      .maybeSingle();
    if (verifyError || !verifyRow) {
      return {
        success: false,
        code: "db_error",
        error: "Hours could not be verified after saving. Please reload and try again.",
      };
    }
    const readBack = readHours((verifyRow as { content?: unknown }).content);
    if (!sameHours(readBack, hours)) {
      return {
        success: false,
        code: "db_error",
        error: "Hours could not be verified after saving. Please reload and try again.",
      };
    }

    return { success: true, data: { hoursSource: "live", hasDraftHours } };
  } catch {
    return { success: false, code: "unexpected", error: "Failed to save opening hours." };
  }
}
