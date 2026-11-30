/**
 * lib/operational-settings.ts
 *
 * Testable persistence core for organizer operational settings (opening hours
 * + site time zone). No "use server", no next/* imports, no auth — auth and
 * revalidation live in the thin wrappers in lib/actions/website-content.ts.
 * The admin client is injected, so behavior tests run against an in-memory
 * mock instead of a database.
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
  type ContentHours,
} from "@/lib/website-content";
import { DEFAULT_SITE_TIMEZONE, isValidIanaTimezone } from "@/lib/date-timezone";
import {
  saveOperationalHoursWithClient as _saveOperationalHoursWithClient,
  type SaveOperationalHoursInput,
} from "@/lib/operational-hours";

// Re-exported as a plain writable assignment (not `export { X } from "y"`, which TypeScript
// compiles to a getter-only accessor) so existing test mocks that reassign
// `operationalSettingsModule.saveOperationalHoursWithClient` keep working unchanged.
export const saveOperationalHoursWithClient = _saveOperationalHoursWithClient;
export type { SaveOperationalHoursInput };

export interface OperationalSettingsData {
  websiteId: string | null;
  websiteSlug: string | null;
  isPublished: boolean;
  hasWebsite: boolean;
  hasBusiness: boolean;
  /** Draft-first hours (what the builder shows). */
  hours: ContentHours | null;
  hoursSource: "draft" | "live" | null;
  hasDraftHours: boolean;
  hasLiveHours: boolean;
  /** Owner's explicit choice (null = platform default applies). */
  timezone: string | null;
  timezoneDefault: string;
  businessCountry: string | null;
}

export type OperationalResult<T> =
  | { success: true; data: T }
  | { success: false; code: string; error: string };

/** Single website-resolution rule: earliest-created site for the tenant. */
export async function resolveOperationalWebsite(organizerId: string, admin: OrderSubmitClient) {
  const [{ data: website }, { data: businesses }] = await Promise.all([
    admin
      .from("tenant_websites")
      .select("id, slug, status, metadata")
      .eq("tenant_id", organizerId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
    admin
      .from("businesses")
      .select("id, country")
      .eq("organizer_id", organizerId)
      .order("created_at", { ascending: true })
      .limit(1),
  ]);
  return { website, businesses: (businesses ?? []) as { id: string; country?: unknown }[] };
}

function readHours(doc: unknown): ContentHours | null {
  return normalizeHours(normalizeContent((doc ?? {}) as Record<string, unknown>).hours) ?? null;
}

/** Testable core of the Settings operational-section read. */
export async function getOperationalSettingsWithClient(
  organizerId: string,
  admin: OrderSubmitClient
): Promise<OperationalResult<OperationalSettingsData>> {
  try {
    const { website, businesses } = await resolveOperationalWebsite(organizerId, admin);
    const businessCountry =
      typeof businesses[0]?.country === "string" && businesses[0].country.trim()
        ? businesses[0].country.trim()
        : null;
    const base: OperationalSettingsData = {
      websiteId: null,
      websiteSlug: null,
      isPublished: false,
      hasWebsite: false,
      hasBusiness: businesses.length > 0,
      hours: null,
      hoursSource: null,
      hasDraftHours: false,
      hasLiveHours: false,
      timezone: null,
      timezoneDefault: DEFAULT_SITE_TIMEZONE,
      businessCountry,
    };
    if (!website) return { success: true, data: base };

    const meta =
      (website as { metadata?: unknown }).metadata && typeof (website as { metadata?: unknown }).metadata === "object"
        ? ((website as { metadata?: unknown }).metadata as Record<string, unknown>)
        : {};
    const storedTz =
      typeof meta.timezone === "string" && meta.timezone.trim() ? meta.timezone.trim() : null;

    const [{ data: liveRow }, { data: draftRow }] = await Promise.all([
      admin.from("website_content").select("content").eq("website_id", (website as { id: string }).id).maybeSingle(),
      admin.from("website_content_drafts").select("content").eq("website_id", (website as { id: string }).id).maybeSingle(),
    ]);
    const liveHours = readHours((liveRow as { content?: unknown } | null)?.content);
    const draftHours = draftRow ? readHours((draftRow as { content?: unknown }).content) : null;

    return {
      success: true,
      data: {
        ...base,
        websiteId: (website as { id: string }).id,
        websiteSlug: ((website as { slug?: unknown }).slug as string) ?? null,
        isPublished: (website as { status?: unknown }).status === "published",
        hasWebsite: true,
        hours: draftHours ?? liveHours,
        hoursSource: draftHours ? "draft" : liveHours ? "live" : null,
        hasDraftHours: draftHours !== null,
        hasLiveHours: liveHours !== null,
        timezone: storedTz,
      },
    };
  } catch {
    return { success: false, code: "unexpected", error: "Failed to load operational settings." };
  }
}

export interface SaveSiteTimezoneInput {
  organizerId: string;
  timezone: string;
}

/**
 * Testable core of the Settings time-zone save: validates the IANA zone,
 * merges metadata.timezone, then reads back to verify.
 */
export async function saveSiteTimezoneWithClient(
  input: SaveSiteTimezoneInput,
  admin: OrderSubmitClient
): Promise<OperationalResult<{ timezone: string }>> {
  const zone = typeof input.timezone === "string" ? input.timezone.trim() : "";
  if (!isValidIanaTimezone(zone)) {
    return { success: false, code: "validation_error", error: "Time zone must be a valid IANA identifier." };
  }

  try {
    const { data: website } = await admin
      .from("tenant_websites")
      .select("id, metadata")
      .eq("tenant_id", input.organizerId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (!website) {
      return { success: false, code: "not_found", error: "Create your website first to set the time zone." };
    }
    const row = website as { id: string; metadata?: unknown };
    const meta =
      row.metadata && typeof row.metadata === "object"
        ? { ...(row.metadata as Record<string, unknown>) }
        : {};
    meta.timezone = zone;
    const { error } = (await admin
      .from("tenant_websites")
      .update({ metadata: meta })
      .eq("id", row.id)) as { error: unknown };
    if (error) {
      return { success: false, code: "db_error", error: "Failed to save the time zone." };
    }

    const { data: verifyRow, error: verifyError } = await admin
      .from("tenant_websites")
      .select("metadata")
      .eq("id", row.id)
      .maybeSingle();
    const stored =
      !verifyError && verifyRow && typeof (verifyRow as { metadata?: unknown }).metadata === "object"
        ? ((verifyRow as { metadata: Record<string, unknown> }).metadata.timezone as unknown)
        : null;
    if (stored !== zone) {
      return {
        success: false,
        code: "db_error",
        error: "Time zone could not be verified after saving. Please reload and try again.",
      };
    }
    return { success: true, data: { timezone: zone } };
  } catch {
    return { success: false, code: "unexpected", error: "Failed to save the time zone." };
  }
}
