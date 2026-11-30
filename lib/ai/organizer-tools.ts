import "server-only";
/**
 * lib/ai/organizer-tools.ts
 *
 * Tenant-scoped tools for the Organizer AI Assistant (Phase 13).
 *
 * Hard constraints:
 * - Every query and mutation is strictly scoped to TenantToolContext.tenantId.
 * - Read tools pass data through output screens (safe columns, masked PII).
 * - Free actions (e.g. setMenuItemSoldOut) execute directly if user has content_write role.
 * - Approval actions (e.g. proposePromoCode, proposePriceChange) insert a pending row into
 *   organizer_ai_proposals with exact parameters. They NEVER mutate live pricing/promos directly.
 * - Forbidden actions (refunds, moving money, deletes, auth/roles) are explicitly prohibited.
 * - Phase 7 data (bookings, reservations, staff) is strictly READ-ONLY.
 */

import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { AIToolDefinition } from "./types";
import { screenToolResult } from "./output-guard";
import {
  TenantToolContext,
  TenantBusinessCapabilities,
  logToolInvocation,
  requireToolContext,
} from "./tools/tenant/tool-context";
import { getCapabilitiesForBusinesses } from "@/lib/org-dashboard-modules";
import { assertWritesAllowed } from "@/lib/ai/kill-switch";
import { normalizeContent, normalizeHours, type ContentHours } from "@/lib/website-content";
import {
  isQuestionOrNonInstruction,
  extractOwnerWordsForNote,
  NOTE_TITLE_MAX_LENGTH,
} from "./organizer-knowledge-shared";
import { parseHoursIntent } from "./organizer-hours-intent";
import { resolveScope } from "./registry/scope-resolver";
import { MENU_ITEMS_SEARCH_ENTITY } from "./registry/entities/menu-items";
import {
  GENERIC_READ_ENTITIES,
  listRecords,
  countRecords,
  sumRecords,
  getRecord,
} from "./registry/generic-reads";
import { SAVE_KNOWLEDGE_NOTE_ACTION } from "./registry/actions/save-knowledge-note";
import { SET_MENU_ITEM_SOLD_OUT_ACTION } from "./registry/actions/set-menu-item-sold-out";
import { PRICE_CHANGE_ACTION } from "./registry/actions/price-change";
import { STORE_HOURS_UPDATE_ACTION } from "./registry/actions/store-hours-update";
import { PROMO_CODE_CREATE_ACTION } from "./registry/actions/promo-code-create";
import { isEntityAvailable } from "./registry/capability-gate";

export interface ActionProposalResult {
  proposalId: string;
  actionType: string;
  title: string;
  description: string;
  parameters: Record<string, unknown>;
  requiredRole: string;
  status: 'pending';
  expiresAt: string;
}

// ---------------------------------------------------------------------------
// 1. Tool Definitions
// ---------------------------------------------------------------------------

export const getBusinessSummaryDefinition: AIToolDefinition = {
  name: "getBusinessSummary",
  description: "Gets high-level summary of the organizer's business: profile details, product count, menu item count, and recent order volume.",
  parameters: {
    type: "object",
    properties: {},
    required: [],
  },
  scope: "tenant_scoped",
};

export const listRecentOrdersDefinition: AIToolDefinition = {
  name: "listRecentOrders",
  description: "Lists recent customer orders with masked personal data. Shows order number, total, status, payment status, and item summary.",
  parameters: {
    type: "object",
    properties: {
      limit: { type: "number", description: "Max orders to return (1-20, default 5)." },
    },
    required: [],
  },
  scope: "tenant_scoped",
};

export const searchMenuDefinition: AIToolDefinition = {
  name: "searchMenu",
  description: "Searches the business menu for dishes, drinks, or items by name or keywords.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Optional name or keyword search string." },
    },
    required: [],
  },
  scope: "tenant_scoped",
};

export const listServicesAndBookingsDefinition: AIToolDefinition = {
  name: "listServicesAndBookings",
  description: "Lists available services and upcoming reservations or appointments. READ-ONLY.",
  parameters: {
    type: "object",
    properties: {
      limit: { type: "number", description: "Max count of items to return (1-20, default 10)." },
    },
    required: [],
  },
  scope: "tenant_scoped",
};

export const setMenuItemSoldOutDefinition: AIToolDefinition = {
  name: "setMenuItemSoldOut",
  description: "Marks a specific menu item as sold out or available. Free action that applies immediately.",
  parameters: {
    type: "object",
    properties: {
      menuItemId: { type: "string", description: "The UUID of the menu item." },
      isSoldOut: { type: "boolean", description: "True to mark sold out; false to mark available." },
    },
    required: ["menuItemId", "isSoldOut"],
  },
  scope: "tenant_scoped",
};

export const proposePromoCodeDefinition: AIToolDefinition = {
  name: "proposePromoCode",
  description: "Drafts a new store promo code for customer discounts. Does NOT create it immediately; returns a proposal card for the owner/manager to review and confirm.",
  parameters: {
    type: "object",
    properties: {
      code: { type: "string", description: "The promo code string, 3-20 uppercase alphanumeric chars (e.g. SUMMER20)." },
      discountType: { type: "string", enum: ["percentage", "fixed_amount"], description: "Percentage discount or fixed amount off." },
      discountValue: { type: "number", description: "Discount value (1-90 for percentage; dollar amount in major units e.g. 5.00 for fixed)." },
      minSpend: { type: "number", description: "Optional minimum purchase subtotal in major units (e.g. 25.00)." },
      maxUses: { type: "number", description: "Optional maximum total uses allowed across all customers." },
      expiresAt: { type: "string", description: "Optional expiration ISO date string." },
    },
    required: ["code", "discountType", "discountValue"],
  },
  scope: "tenant_scoped",
};

export const proposePriceChangeDefinition: AIToolDefinition = {
  name: "proposePriceChange",
  description: "Proposes changing the price of a menu item or product. Does NOT change the price immediately; returns a confirmation proposal card.",
  parameters: {
    type: "object",
    properties: {
      itemType: { type: "string", enum: ["menu_item", "product"], description: "Type of item: menu_item or product." },
      itemId: { type: "string", description: "The UUID of the menu item or product." },
      newPrice: { type: "number", description: "The proposed new price in currency units (e.g. 14.50)." },
    },
    required: ["itemType", "itemId", "newPrice"],
  },
  scope: "tenant_scoped",
};

export const draftProductDescriptionDefinition: AIToolDefinition = {
  name: "draftProductDescription",
  description: "Drafts marketing copy, tags, and product description. Returns text only; does not mutate catalog.",
  parameters: {
    type: "object",
    properties: {
      productName: { type: "string", description: "Name of the product or dish." },
      keyFeatures: {
        type: "array",
        items: { type: "string" },
        description: "List of key features, ingredients, or highlights.",
      },
      tone: { type: "string", description: "Optional tone: e.g. playful, professional, artisanal, elegant." },
    },
    required: ["productName"],
  },
  scope: "tenant_scoped",
};

export const draftSocialPostDefinition: AIToolDefinition = {
  name: "draftSocialPost",
  description: "Drafts social media post copy for Instagram, Twitter/X, or Facebook promoting an item, event, or announcement.",
  parameters: {
    type: "object",
    properties: {
      topic: { type: "string", description: "Topic or focus of the post." },
      platform: { type: "string", enum: ["instagram", "twitter", "facebook", "general"], description: "Target social platform." },
      promoDetails: { type: "string", description: "Optional promo code, discount, or event details." },
    },
    required: ["topic"],
  },
  scope: "tenant_scoped",
};

export const draftAnnouncementDefinition: AIToolDefinition = {
  name: "draftAnnouncement",
  description: "Drafts customer-facing announcement or banner text. Returns text only.",
  parameters: {
    type: "object",
    properties: {
      headline: { type: "string", description: "Core announcement headline." },
      details: { type: "string", description: "Key facts or background details to convey." },
    },
    required: ["headline", "details"],
  },
  scope: "tenant_scoped",
};

export const listVehiclesDefinition: AIToolDefinition = {
  name: "listVehicles",
  description:
    "Lists physical fleet inventory with counts by operational status and category, vehicle make/model/year, and plate-safe identifier. Strictly read-only and tenant-scoped. Available only for businesses with rental/fleet capability.",
  parameters: {
    type: "object",
    properties: {
      status: {
        type: "string",
        enum: ["available", "rented", "maintenance", "out_of_service"],
        description: "Optional filter by vehicle status.",
      },
      categoryId: {
        type: "string",
        description: "Optional filter by vehicle category ID.",
      },
      limit: {
        type: "number",
        description: "Maximum number of vehicles to return (default 20, max 50).",
      },
    },
  },
  scope: "tenant_scoped",
};

export const getFleetSummaryDefinition: AIToolDefinition = {
  name: "getFleetSummary",
  description:
    "Returns operational fleet summary metrics: total vehicles, available, in use (rented), in maintenance, and out of service, with category breakdown. Strictly read-only and tenant-scoped. Available only for businesses with rental/fleet capability.",
  parameters: {
    type: "object",
    properties: {
      businessId: {
        type: "string",
        description: "Optional filter by business ID.",
      },
    },
  },
  scope: "tenant_scoped",
};

export const listUpcomingRentalBookingsDefinition: AIToolDefinition = {
  name: "listUpcomingRentalBookings",
  description:
    "Lists upcoming confirmed, active, and pending vehicle rental bookings. Excludes sensitive driver license and DOB data. Strictly read-only and tenant-scoped. Available only for businesses with rental/fleet capability.",
  parameters: {
    type: "object",
    properties: {
      status: {
        type: "string",
        enum: ["confirmed", "active", "pending"],
        description: "Optional filter by booking status.",
      },
      limit: {
        type: "number",
        description: "Maximum bookings to return (default 10, max 30).",
      },
    },
  },
  scope: "tenant_scoped",
};

export const getRevenueSummaryDefinition: AIToolDefinition = {
  name: "getRevenueSummary",
  description:
    "Returns revenue and sales financial statistics for a time period (this_month, last_month, all_time, or custom date range). Filtered on created_at (booking/order creation date). Returns: totalRevenue (all collected funds including advances and partial payments), totalRefunded, totalOutstanding (unpaid balance on active/confirmed/pending/completed bookings), completedOutstanding (finished rentals owed payment), totalVoided (unpaid on cancelled/expired), noShow (unpaid on no-shows, reported separately for fee recovery), needsAttention (cancelled bookings with collected funds that have not been refunded), outstandingByBookingStatus, and dateFieldNote. Strictly read-only and tenant-scoped.",
  parameters: {
    type: "object",
    properties: {
      period: {
        type: "string",
        enum: ["this_month", "last_month", "all_time", "custom"],
        description: "Time period for the financial summary. Defaults to this_month.",
      },
      startDate: {
        type: "string",
        description: "ISO date string for start of custom range (e.g. 2026-11-01).",
      },
      endDate: {
        type: "string",
        description: "ISO date string for end of custom range (e.g. 2026-11-30).",
      },
    },
  },
  scope: "tenant_scoped",
};

export const listPaymentsAndRefundsDefinition: AIToolDefinition = {
  name: "listPaymentsAndRefunds",
  description:
    "Lists payment, transaction, and refund records with safe audit columns (reference number, amount, payment status, customer name, date). Strictly excludes credit cards, CVVs, and payment credentials. Strictly read-only and tenant-scoped.",
  parameters: {
    type: "object",
    properties: {
      status: {
        type: "string",
        enum: ["all", "paid", "refunded", "unpaid"],
        description: "Filter by payment status. Defaults to all.",
      },
      limit: {
        type: "number",
        description: "Maximum records to return (default 20, max 50).",
      },
    },
  },
  scope: "tenant_scoped",
};

export const proposeKnowledgeNoteDefinition: AIToolDefinition = {
  name: "proposeKnowledgeNote",
  description:
    "Proposes saving a short titled knowledge note or policy for this business ONLY when the organizer explicitly instructs you to remember, save, or record something (e.g. 'remember that...', 'note that our deposit is $200', 'save our policy: ...'). MUST NEVER be called for questions (e.g. 'so no refund policy set up yet?' or 'what is our policy?'). For questions, answer directly in plain text and state 'I don't have that on file' if nothing is stored. The body MUST use the owner's exact words from their message, never invented or assumed rules.",
  parameters: {
    type: "object",
    properties: {
      title: {
        type: "string",
        description: "Short title for the note (max 100 characters, e.g. 'Holiday Closures: Christmas' or 'Cancellation Policy').",
      },
      body: {
        type: "string",
        description: "Clear factual content of the policy or rule taken directly from the owner's instruction (max 1,500 characters). Must not contain customer emails, phone numbers, or secrets.",
      },
    },
    required: ["title", "body"],
  },
  scope: "tenant_scoped",
};

const HOURS_DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

const HOURS_DAY_FULL_NAMES: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** "09:00" -> "9:00 AM". Stored hours are always validated 24-hour HH:MM (website-hours.ts). */
function formatTime12h(value: string): string {
  const [hStr, mStr] = value.split(":");
  const h24 = Number(hStr);
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mStr} ${period}`;
}

/** Single-day range for the hours-change proposal summary (e.g. "9:00 AM–5:00 PM", "Closed", "Not on file"). */
function formatDayRangeForSummary(
  entry: { open?: string; close?: string; closed?: boolean } | null | undefined
): string {
  if (!entry) return "Not on file";
  if (entry.closed) return "Closed";
  if (entry.open && entry.close) return `${formatTime12h(entry.open)}–${formatTime12h(entry.close)}`;
  return "Not on file";
}

export const proposeStoreHoursDefinition: AIToolDefinition = {
  name: "proposeStoreHours",
  description:
    "Proposes an update to the business's weekly opening hours, for a message that gives (or, as a short follow-up like 'yes, do it', confirms) a day and a time to change — e.g. 'close Sundays', 'open Mondays from 10am to 10pm'. Never for questions about current hours (e.g. 'what are our hours?'); answer those directly instead, saying 'not on file' rather than guessing or saying 'closed'. The day and time are read from the owner's own words, not from arguments passed here — pass {} and let the day/time be determined from the conversation. Do not call this if the business has no website or hours record. The owner must confirm the preview before anything is written.",
  parameters: {
    type: "object",
    properties: {},
  },
  scope: "tenant_scoped",
};

export const ORGANIZER_AI_TOOL_DEFINITIONS: AIToolDefinition[] = [
  getBusinessSummaryDefinition,
  getRevenueSummaryDefinition,
  listPaymentsAndRefundsDefinition,
  proposeKnowledgeNoteDefinition,
  proposeStoreHoursDefinition,
  listRecentOrdersDefinition,
  searchMenuDefinition,
  listServicesAndBookingsDefinition,
  listVehiclesDefinition,
  getFleetSummaryDefinition,
  listUpcomingRentalBookingsDefinition,
  setMenuItemSoldOutDefinition,
  proposePromoCodeDefinition,
  proposePriceChangeDefinition,
  draftProductDescriptionDefinition,
  draftSocialPostDefinition,
  draftAnnouncementDefinition,
];

/**
 * Loads the authoritative capabilities, offerings, and catalog signals
 * for an organizer's linked business(es).
 */
export async function loadOrganizerCapabilities(
  tenantId: string,
  adminClient = createSupabaseAdmin()
): Promise<TenantBusinessCapabilities> {
  try {
    const { data: businesses } = await adminClient
      .from("businesses")
      .select("id, name, industry, category, business_type, offerings, status")
      .eq("organizer_id", tenantId);

    const activeBusinesses = (businesses || []).filter(
      (b: { status?: string }) => b.status !== "archived"
    );

    const rawCaps = getCapabilitiesForBusinesses(
      activeBusinesses as Array<{
        industry?: string | null;
        category?: string | null;
        business_type?: string | null;
      }>
    );

    const offerings = Array.from(
      new Set(
        activeBusinesses.flatMap((b: { offerings?: unknown }) =>
          Array.isArray(b.offerings)
            ? b.offerings.filter((o): o is string => typeof o === "string")
            : []
        )
      )
    );

    const businessTypes = Array.from(
      new Set(
        activeBusinesses
          .map((b: { business_type?: string | null }) => b.business_type)
          .filter((t): t is string => Boolean(t))
      )
    );

    // Check catalog presence so existing rows are never stranded
    const [menuRes, servRes, vehRes, websiteRes] = await Promise.all([
      adminClient
        .from("menu_items")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", tenantId),
      adminClient
        .from("services")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", tenantId),
      adminClient
        .from("vehicles")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", tenantId),
      adminClient
        .from("tenant_websites")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", tenantId),
    ]);

    const hasMenuRows = (menuRes?.count ?? 0) > 0;
    const hasServiceRows = (servRes?.count ?? 0) > 0;
    const hasVehicleRows = (vehRes?.count ?? 0) > 0;
    const websiteData = (websiteRes as { data?: unknown } | null)?.data;
    const hasWebsite =
      (websiteRes?.count ?? 0) > 0 || (Array.isArray(websiteData) && websiteData.length > 0);

    const hasMenu = rawCaps.includes("MENU") || hasMenuRows;
    const hasProducts = rawCaps.includes("PRODUCTS");
    const hasServices = rawCaps.includes("SERVICES") || hasServiceRows;
    const hasRentals =
      rawCaps.includes("VEHICLE_RENTAL") ||
      rawCaps.includes("VEHICLES") ||
      hasVehicleRows;
    const hasBookingsOrReservations =
      rawCaps.includes("BOOKINGS") ||
      rawCaps.includes("RESERVATIONS") ||
      rawCaps.includes("TABLES") ||
      rawCaps.includes("APPOINTMENTS");

    return {
      capabilities: rawCaps,
      offerings,
      businessTypes,
      hasMenu,
      hasProducts,
      hasServices,
      hasRentals,
      hasBookingsOrReservations,
      hasWebsite,
    };
  } catch {
    return {
      capabilities: [],
      offerings: [],
      businessTypes: [],
      hasMenu: false,
      hasProducts: false,
      hasServices: false,
      hasRentals: false,
      hasBookingsOrReservations: false,
      hasWebsite: false,
    };
  }
}

// ---------------------------------------------------------------------------
// Commit 16a: generic, registry-driven reads (list_records/count_records/
// sum_records/get_record). The `entity` enum is built from
// GENERIC_READ_ENTITIES's own keys so a future entity never needs its
// description text edited by hand. Capability and role gating happen
// per-entity inside lib/ai/registry/generic-reads.ts, not at the tool
// level — these 4 definitions are offered unconditionally, the same way
// getRevenueSummary/listPaymentsAndRefunds already are.
// ---------------------------------------------------------------------------

const GENERIC_READ_ENTITY_KEYS = Object.keys(GENERIC_READ_ENTITIES);

export const listRecordsDefinition: AIToolDefinition = {
  name: "list_records",
  description:
    "Lists rows for a known business entity (e.g. vehicles_read, orders_read), scoped to this business only, capped at a fixed row limit. Prefer count_records/sum_records over this when the owner only wants a number.",
  parameters: {
    type: "object",
    properties: {
      entity: { type: "string", enum: GENERIC_READ_ENTITY_KEYS, description: "Which entity to read." },
      filters: { type: "object", description: "Optional column -> value filters, from that entity's allowed filter columns only." },
      dateRange: {
        type: "object",
        description: "Optional {from, to} ISO date strings, only for entities with a date field.",
        properties: { from: { type: "string" }, to: { type: "string" } },
      },
      limit: { type: "number", description: "Optional row limit; always capped server-side regardless of this value." },
    },
    required: ["entity"],
  },
  scope: "tenant_scoped",
};

export const countRecordsDefinition: AIToolDefinition = {
  name: "count_records",
  description:
    "Returns the exact count of rows for a known business entity, scoped to this business only — a true database count, never limited by any row cap. Use this for any 'how many' question.",
  parameters: {
    type: "object",
    properties: {
      entity: { type: "string", enum: GENERIC_READ_ENTITY_KEYS, description: "Which entity to count." },
      filters: { type: "object", description: "Optional column -> value filters, from that entity's allowed filter columns only." },
      dateRange: {
        type: "object",
        description: "Optional {from, to} ISO date strings, only for entities with a date field.",
        properties: { from: { type: "string" }, to: { type: "string" } },
      },
    },
    required: ["entity"],
  },
  scope: "tenant_scoped",
};

export const sumRecordsDefinition: AIToolDefinition = {
  name: "sum_records",
  description:
    "Sums a known business entity's amount field (e.g. total rental revenue), scoped to this business only. Only works for entities with a summable field. If the result's truncated flag is true, report the total as partial (a lower bound), not as the final number.",
  parameters: {
    type: "object",
    properties: {
      entity: { type: "string", enum: GENERIC_READ_ENTITY_KEYS, description: "Which entity to sum." },
      filters: { type: "object", description: "Optional column -> value filters, from that entity's allowed filter columns only." },
      dateRange: {
        type: "object",
        description: "Optional {from, to} ISO date strings, only for entities with a date field.",
        properties: { from: { type: "string" }, to: { type: "string" } },
      },
    },
    required: ["entity"],
  },
  scope: "tenant_scoped",
};

export const getRecordDefinition: AIToolDefinition = {
  name: "get_record",
  description: "Gets one row of a known business entity by id, scoped to this business only.",
  parameters: {
    type: "object",
    properties: {
      entity: { type: "string", enum: GENERIC_READ_ENTITY_KEYS, description: "Which entity to read." },
      id: { type: "string", description: "The row id." },
    },
    required: ["entity", "id"],
  },
  scope: "tenant_scoped",
};

/**
 * Filters the available tool definitions based on the business's capabilities.
 * If a business does not have a store, proposePromoCode is excluded.
 * If a business does not have a menu, searchMenu and setMenuItemSoldOut are excluded.
 */
export function getToolsForCapabilities(
  caps: TenantBusinessCapabilities
): AIToolDefinition[] {
  const tools: AIToolDefinition[] = [
    getBusinessSummaryDefinition,
    getRevenueSummaryDefinition,
    listPaymentsAndRefundsDefinition,
    proposeKnowledgeNoteDefinition,
    draftSocialPostDefinition,
    draftAnnouncementDefinition,
  ];

  // Opening-hours changes require a website/hours record to write to.
  if (caps.hasWebsite) {
    tools.push(proposeStoreHoursDefinition);
  }

  if (isEntityAvailable(MENU_ITEMS_SEARCH_ENTITY, caps)) {
    tools.push(searchMenuDefinition);
  }

  if (isEntityAvailable(SET_MENU_ITEM_SOLD_OUT_ACTION, caps)) {
    tools.push(setMenuItemSoldOutDefinition);
  }

  if (caps.hasProducts) {
    tools.push(proposePromoCodeDefinition);
  }

  if (caps.hasMenu || caps.hasProducts) {
    tools.push(proposePriceChangeDefinition);
  }

  if (
    caps.hasProducts ||
    caps.hasMenu ||
    caps.capabilities.includes("ORDERS") ||
    caps.capabilities.includes("ONLINE_ORDERING")
  ) {
    tools.push(listRecentOrdersDefinition);
  }

  if (
    caps.hasServices ||
    caps.hasBookingsOrReservations
  ) {
    tools.push(listServicesAndBookingsDefinition);
  }

  if (caps.hasRentals) {
    tools.push(listVehiclesDefinition);
    tools.push(getFleetSummaryDefinition);
    tools.push(listUpcomingRentalBookingsDefinition);
  }

  if (caps.hasProducts || caps.hasMenu || caps.hasServices) {
    tools.push(draftProductDescriptionDefinition);
  }

  // Commit 16a: offered unconditionally, like getRevenueSummary/
  // listPaymentsAndRefunds above — per-entity capability/role gating
  // happens inside lib/ai/registry/generic-reads.ts at call time, not here.
  tools.push(listRecordsDefinition, countRecordsDefinition, sumRecordsDefinition, getRecordDefinition);

  return tools;
}

// ---------------------------------------------------------------------------
// 2. Tool Implementations
// ---------------------------------------------------------------------------

function maskEmail(email?: string | null): string | null {
  if (!email || !email.includes("@")) return null;
  const [user, domain] = email.split("@");
  if (user.length <= 2) return `${user[0]}***@${domain}`;
  return `${user.slice(0, 2)}***@${domain}`;
}

function maskPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const clean = phone.replace(/\D/g, "");
  if (clean.length < 4) return "***";
  return `***-***-${clean.slice(-4)}`;
}

function maskName(name?: string | null): string {
  if (!name) return "Customer";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export async function getBusinessSummary(
  ctx: TenantToolContext,
  _args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "getBusinessSummary", _args);
  const admin = createSupabaseAdmin();

  const [orgRes, menuRes, ordersRes, catalogCountsRes] = await Promise.all([
    admin.from("organizers").select("id, name, slug, status").eq("id", tenantId).maybeSingle(),
    admin.from("menu_items").select("id, is_active, is_sold_out", { count: "exact" }).eq("organizer_id", tenantId),
    admin.from("orders").select("id, total_amount, currency, status", { count: "exact" }).eq("organizer_id", tenantId).limit(50),
    // products.business_id is a nullable FK to businesses(id), never equal to organizer_id —
    // a direct .eq("business_id", tenantId) filter here always returns zero/wrong rows.
    // overview_catalog_counts joins products -> businesses -> organizer_id server-side instead.
    admin.rpc("overview_catalog_counts", { p_organizer_id: tenantId }),
  ]);

  const menuItems = menuRes.data || [];
  const activeMenuItems = menuItems.filter((i) => i.is_active && !i.is_sold_out).length;
  const soldOutMenuItems = menuItems.filter((i) => i.is_sold_out).length;

  const orders = ordersRes.data || [];
  const openOrdersCount = orders.filter((o) => ["pending", "accepted", "preparing"].includes(o.status)).length;
  const completedOrdersCount = orders.filter((o) => o.status === "completed").length;

  const catalogCounts = (catalogCountsRes.data ?? {}) as { products_active?: number };

  const summary = {
    businessName: orgRes.data?.name ?? "Business",
    slug: orgRes.data?.slug ?? "",
    status: orgRes.data?.status ?? "active",
    totalMenuItems: menuRes.count ?? menuItems.length,
    activeMenuItems,
    soldOutMenuItems,
    totalProducts: catalogCounts.products_active ?? 0,
    recentOrdersCount: ordersRes.count ?? orders.length,
    openOrdersCount,
    completedOrdersCount,
  };

  const screened = screenToolResult("getBusinessSummary", [summary] as object[], "summary");
  logToolInvocation(ctx, null, "getBusinessSummary", _args, "allowed", "success", 1);
  return (screened[0] ?? summary) as Record<string, unknown>;
}

export async function listRecentOrders(
  ctx: TenantToolContext,
  args: { limit?: number }
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "listRecentOrders", args);
  const limit = Math.min(Math.max(Number(args.limit) || 5, 1), 20);
  const admin = createSupabaseAdmin();

  const { data, error } = await admin
    .from("orders")
    .select("id, order_number, customer_name, customer_email, customer_phone, fulfilment_type, currency, total_amount, status, payment_status, items, created_at")
    .eq("organizer_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    logToolInvocation(ctx, null, "listRecentOrders", args, "allowed", "error", 0, error.message);
    throw new Error(`Failed to load orders: ${error.message}`);
  }

  const safeOrders = (data || []).map((o) => {
    let itemCount = 0;
    if (Array.isArray(o.items)) {
      itemCount = o.items.reduce((acc, item) => acc + (Number((item as Record<string, unknown>)?.quantity) || 1), 0);
    }

    return {
      id: o.id,
      orderNumber: o.order_number,
      customerName: maskName(o.customer_name),
      customerEmail: maskEmail(o.customer_email),
      customerPhone: maskPhone(o.customer_phone),
      fulfilmentType: o.fulfilment_type,
      currency: o.currency,
      totalAmount: o.total_amount,
      status: o.status,
      paymentStatus: o.payment_status,
      itemCount,
      createdAt: o.created_at,
    };
  });

  const screenedOrders = screenToolResult("listRecentOrders", safeOrders as object[], "order");
  logToolInvocation(ctx, null, "listRecentOrders", args, "allowed", "success", screenedOrders.length);
  return { orders: screenedOrders, count: screenedOrders.length };
}

export async function searchMenu(
  ctx: TenantToolContext,
  args: { query?: string }
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "searchMenu", args);
  const admin = createSupabaseAdmin();

  // Ported onto the registry (lib/ai/registry): the scope column and the exposed column
  // list both come from MENU_ITEMS_SEARCH_ENTITY now, instead of being hardcoded here.
  const { column: scopeColumn, value: scopeValue } = await resolveScope(MENU_ITEMS_SEARCH_ENTITY.scope, tenantId);
  let queryBuilder = admin
    .from(MENU_ITEMS_SEARCH_ENTITY.table)
    .select(MENU_ITEMS_SEARCH_ENTITY.safeColumns.join(", "))
    .eq(scopeColumn, scopeValue);

  if (args.query && typeof args.query === "string" && args.query.trim()) {
    queryBuilder = queryBuilder.ilike("name", `%${args.query.trim()}%`);
  }

  const { data, error } = await queryBuilder.order("name").limit(30);

  if (error) {
    logToolInvocation(ctx, null, "searchMenu", args, "allowed", "error", 0, error.message);
    throw new Error(`Failed to query menu: ${error.message}`);
  }

  // MENU_ITEMS_SEARCH_ENTITY.safeColumns.join(", ") is a dynamic (non-literal) string,
  // which collapses supabase-js's inferred row type to GenericStringError — cast
  // explicitly to the shape those exact columns produce, rather than widen the select.
  interface MenuItemRow {
    id: string;
    name: string;
    description: string | null;
    price: number | null;
    is_active: boolean;
    is_sold_out: boolean;
    dietary_tags: string[] | null;
  }
  const rows = (data || []) as unknown as MenuItemRow[];

  const items = rows.map((item) => ({
    id: item.id,
    name: item.name,
    description: item.description,
    price: item.price,
    isActive: item.is_active,
    isSoldOut: item.is_sold_out,
    dietaryTags: item.dietary_tags,
  }));

  const screenedItems = screenToolResult("searchMenu", items as object[], "menu_item");
  logToolInvocation(ctx, null, "searchMenu", args, "allowed", "success", screenedItems.length);
  return { items: screenedItems, count: screenedItems.length };
}

export async function listServicesAndBookings(
  ctx: TenantToolContext,
  args: { limit?: number }
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "listServicesAndBookings", args);
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 20);
  const admin = createSupabaseAdmin();

  const [servicesRes, reservationsRes] = await Promise.all([
    admin
      .from("services")
      .select("id, title, duration_minutes, price, is_active")
      .eq("organizer_id", tenantId)
      .order("title")
      .limit(limit),
    admin
      .from("reservations")
      .select("id, reservation_number, booking_type, customer_name, party_size, starts_at, status")
      .eq("organizer_id", tenantId)
      .order("starts_at", { ascending: true })
      .limit(limit),
  ]);

  const services = (servicesRes.data || []).map((s) => ({
    id: s.id,
    title: s.title,
    durationMinutes: s.duration_minutes,
    price: s.price,
    isActive: s.is_active,
  }));

  const reservations = (reservationsRes.data || []).map((r) => ({
    id: r.id,
    reservationNumber: r.reservation_number,
    bookingType: r.booking_type,
    customerName: maskName(r.customer_name),
    partySize: r.party_size,
    startsAt: r.starts_at,
    status: r.status,
  }));

  const screenedServices = screenToolResult("listServicesAndBookings", services as object[], "service");
  const screenedReservations = screenToolResult("listServicesAndBookings", reservations as object[], "reservation");
  logToolInvocation(ctx, null, "listServicesAndBookings", args, "allowed", "success", screenedServices.length + screenedReservations.length);
  return {
    services: screenedServices,
    upcomingBookings: screenedReservations,
    notice: "Phase 7 booking/reservation data is read-only.",
  };
}

export async function setMenuItemSoldOut(
  ctx: TenantToolContext,
  args: { menuItemId: string; isSoldOut: boolean }
): Promise<Record<string, unknown>> {
  requireToolContext(ctx, "setMenuItemSoldOut", args);

  // RBAC check: content write role required. Ported onto the registry (commit 9) —
  // minimumRole comes from SET_MENU_ITEM_SOLD_OUT_ACTION, which is
  // ENTITY_ROLES_CONTENT_WRITE — same value, same behavior.
  if (!SET_MENU_ITEM_SOLD_OUT_ACTION.minimumRole.includes(ctx.role)) {
    logToolInvocation(ctx, null, "setMenuItemSoldOut", args, "denied", "error", 0, "Insufficient role for menu update");
    throw new Error("Permission denied: setting item sold out status requires manager, editor, admin, or owner role.");
  }

  await assertWritesAllowed(ctx);

  const params = {
    menuItemId: await SET_MENU_ITEM_SOLD_OUT_ACTION.fields.menuItemId.validate(args.menuItemId, ctx),
    isSoldOut: await SET_MENU_ITEM_SOLD_OUT_ACTION.fields.isSoldOut.validate(args.isSoldOut, ctx),
  };

  try {
    const result = await SET_MENU_ITEM_SOLD_OUT_ACTION.execute(params, ctx);
    logToolInvocation(ctx, null, "setMenuItemSoldOut", args, "allowed", "success", 1);
    return result;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logToolInvocation(ctx, null, "setMenuItemSoldOut", args, "allowed", "error", 0, message);
    throw err;
  }
}

export async function proposePromoCode(
  ctx: TenantToolContext,
  args: {
    code: string;
    discountType: "percentage" | "fixed_amount";
    discountValue: number;
    minSpend?: number;
    maxUses?: number;
    expiresAt?: string;
  }
): Promise<ActionProposalResult> {
  const tenantId = requireToolContext(ctx, "proposePromoCode", args);

  // Ported onto the registry: minimumRole comes from PROMO_CODE_CREATE_ACTION, which is
  // ENTITY_ROLES_MANAGE — same value, same behavior.
  if (!PROMO_CODE_CREATE_ACTION.minimumRole.includes(ctx.role)) {
    logToolInvocation(ctx, null, "proposePromoCode", args, "denied", "error", 0, "Insufficient role for proposing promo code");
    throw new Error("Permission denied: creating promo code proposals requires manager, admin, or owner role.");
  }

  await assertWritesAllowed(ctx);

  // Single source of truth for the code shape and the unconditional positive-value
  // rule, shared with confirm-time resolveFields via PROMO_CODE_CREATE_ACTION.fields.
  const rawCode = await PROMO_CODE_CREATE_ACTION.fields.code.validate(args.code, ctx);
  const val = await PROMO_CODE_CREATE_ACTION.fields.discountValue.validate(args.discountValue, ctx);

  const parameters = {
    code: rawCode,
    discountType: await PROMO_CODE_CREATE_ACTION.fields.discountType.validate(args.discountType, ctx),
    discountValue: val,
    minSpend: await PROMO_CODE_CREATE_ACTION.fields.minSpend.validate(args.minSpend, ctx),
    maxUses: await PROMO_CODE_CREATE_ACTION.fields.maxUses.validate(args.maxUses, ctx),
    expiresAt: await PROMO_CODE_CREATE_ACTION.fields.expiresAt.validate(args.expiresAt, ctx),
  };

  // Cross-field rules (percentage range, minSpend/maxUses/expiresAt bounds) -- NOT
  // field validators, since they depend on more than one field at once. Single source
  // of truth shared with confirm-time resolveFields via PROMO_CODE_CREATE_ACTION.validateAll.
  await PROMO_CODE_CREATE_ACTION.validateAll?.(parameters, ctx);

  const discountSummary =
    args.discountType === "percentage" ? `${Math.round(val)}% off` : `$${val.toFixed(2)} off`;
  const minSpendSummary = args.minSpend ? ` (min spend $${Number(args.minSpend).toFixed(2)})` : "";
  const title = `Create Promo Code ${rawCode}`;
  const description = `Apply ${discountSummary} store-wide${minSpendSummary}. Max uses: ${args.maxUses || "unlimited"}.`;

  const admin = createSupabaseAdmin();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  const { data, error } = await admin
    .from("organizer_ai_proposals")
    .insert({
      tenant_id: tenantId,
      user_id: ctx.userId,
      conversation_id: ctx.conversationId || null,
      action_type: "promo_code_create",
      title,
      description,
      parameters,
      required_role: "manager",
      status: "pending",
      expires_at: expiresAt,
    })
    .select("id")
    .single();

  if (error || !data) {
    logToolInvocation(ctx, null, "proposePromoCode", args, "allowed", "error", 0, error?.message);
    throw new Error(`Failed to store proposal: ${error?.message || "unknown error"}`);
  }

  logToolInvocation(ctx, null, "proposePromoCode", args, "allowed", "success", 1);
  return {
    proposalId: data.id,
    actionType: "promo_code_create",
    title,
    description,
    parameters,
    requiredRole: "manager",
    status: "pending",
    expiresAt,
  };
}

export async function proposePriceChange(
  ctx: TenantToolContext,
  args: {
    itemType: "menu_item" | "product";
    itemId: string;
    newPrice: number;
  }
): Promise<ActionProposalResult> {
  const tenantId = requireToolContext(ctx, "proposePriceChange", args);

  // Ported onto the registry: minimumRole comes from PRICE_CHANGE_ACTION, which is
  // ENTITY_ROLES_MANAGE — same value, same behavior.
  if (!PRICE_CHANGE_ACTION.minimumRole.includes(ctx.role)) {
    logToolInvocation(ctx, null, "proposePriceChange", args, "denied", "error", 0, "Insufficient role for proposing price change");
    throw new Error("Permission denied: proposing price changes requires manager, admin, or owner role.");
  }

  await assertWritesAllowed(ctx);

  // Single source of truth for the price rule (0-999,999.99), shared with confirm-time
  // resolveFields via PRICE_CHANGE_ACTION.fields.newPrice.
  const price = await PRICE_CHANGE_ACTION.fields.newPrice.validate(args.newPrice, ctx);

  const admin = createSupabaseAdmin();
  let itemName = "Item";
  let oldPrice = 0;

  if (args.itemType === "menu_item") {
    const { data: item, error } = await admin
      .from("menu_items")
      .select("id, name, price")
      .eq("id", args.itemId)
      .eq("organizer_id", tenantId)
      .maybeSingle();

    if (error || !item) {
      throw new Error("Menu item not found in this organization.");
    }
    itemName = item.name;
    oldPrice = Number(item.price);
  } else {
    // products has no price column at all — the charged price lives on Stripe (products.
    // stripe_price_id) and Stripe prices are immutable once created; changing one means
    // creating a new Stripe Price object and repointing stripe_price_id, which this
    // assistant does not do. Refuse clearly instead of creating a proposal that would
    // fail (or silently do nothing) at confirm time.
    logToolInvocation(ctx, null, "proposePriceChange", args, "denied", "error", 0, "Product prices are Stripe-managed, not a plain column");
    throw new Error(
      "Store product prices are set through Stripe and can't be changed from here yet. Please update the price from the Products page."
    );
  }

  const title = `Update Price: ${itemName}`;
  const description = `Change price from $${oldPrice.toFixed(2)} to $${price.toFixed(2)}`;
  const parameters = {
    itemType: args.itemType,
    itemId: args.itemId,
    itemName,
    oldPrice,
    newPrice: price,
  };

  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from("organizer_ai_proposals")
    .insert({
      tenant_id: tenantId,
      user_id: ctx.userId,
      conversation_id: ctx.conversationId || null,
      action_type: "price_change",
      title,
      description,
      parameters,
      required_role: "manager",
      status: "pending",
      expires_at: expiresAt,
    })
    .select("id")
    .single();

  if (error || !data) {
    logToolInvocation(ctx, null, "proposePriceChange", args, "allowed", "error", 0, error?.message);
    throw new Error(`Failed to store proposal: ${error?.message || "unknown error"}`);
  }

  logToolInvocation(ctx, null, "proposePriceChange", args, "allowed", "success", 1);
  return {
    proposalId: data.id,
    actionType: "price_change",
    title,
    description,
    parameters,
    requiredRole: "manager",
    status: "pending",
    expiresAt,
  };
}

export async function proposeKnowledgeNote(
  ctx: TenantToolContext,
  args: {
    title: string;
    body: string;
  }
): Promise<ActionProposalResult> {
  const tenantId = requireToolContext(ctx, "proposeKnowledgeNote", args);

  // Ported onto the registry (lib/ai/registry): the minimum role now comes from
  // SAVE_KNOWLEDGE_NOTE_ACTION.minimumRole, which is ENTITY_ROLES_MANAGE — same value,
  // same behavior. The confirm-side dispatch is not yet rewired (see that file's header).
  if (!SAVE_KNOWLEDGE_NOTE_ACTION.minimumRole.includes(ctx.role)) {
    logToolInvocation(ctx, null, "proposeKnowledgeNote", args, "denied", "error", 0, "Insufficient role for proposing knowledge note");
    throw new Error("Permission denied: proposing knowledge notes requires manager, admin, or owner role.");
  }

  await assertWritesAllowed(ctx);

  // Guard: the server-set owner prompt is the only source of truth for note text.
  // Without it we cannot verify the owner's words, so we fail closed.
  const ownerPrompt = (ctx.activeUserPrompt || "").trim();
  if (!ownerPrompt) {
    logToolInvocation(
      ctx,
      null,
      "proposeKnowledgeNote",
      args,
      "denied",
      "error",
      0,
      "Rejected: no active owner prompt to verify the note text"
    );
    throw new Error(
      "Cannot propose knowledge note: no owner instruction is available to verify the note text."
    );
  }

  // Guard: Teach-by-chat explicit instruction check.
  // Questions (e.g. 'so no refund policy set up yet?') must never create proposals.
  if (isQuestionOrNonInstruction(ownerPrompt)) {
    logToolInvocation(
      ctx,
      null,
      "proposeKnowledgeNote",
      args,
      "denied",
      "error",
      0,
      "Rejected: prompt is a question, not an explicit instruction to save"
    );
    throw new Error(
      "Cannot propose knowledge note: the organizer asked a question, not an explicit instruction to remember or save something. Answer questions directly in plain text with 'I don't have that on file' if nothing is stored."
    );
  }

  const rawTitle = String(args.title || "").trim();

  // The model-supplied body is deliberately ignored. The stored text is the
  // clause cut verbatim from the owner's message after the directive.
  const ownerWords = extractOwnerWordsForNote(ownerPrompt);
  if (!ownerWords) {
    logToolInvocation(
      ctx,
      null,
      "proposeKnowledgeNote",
      args,
      "denied",
      "error",
      0,
      "Rejected: owner message has no explicit save directive with a note clause"
    );
    throw new Error(
      "Cannot propose knowledge note: the owner's message does not contain an explicit instruction with note text to save."
    );
  }
  const rawBody = ownerWords;

  // Validated through the registry definition (single source of truth for note rules).
  const validatedTitle = await SAVE_KNOWLEDGE_NOTE_ACTION.fields.title.validate(rawTitle, ctx);
  const validatedBody = await SAVE_KNOWLEDGE_NOTE_ACTION.fields.body.validate(rawBody, ctx);

  const title = `Save Knowledge Note: ${validatedTitle}`;
  const description = validatedBody.length > 120 ? `${validatedBody.slice(0, 117)}...` : validatedBody;
  const parameters = {
    title: validatedTitle,
    body: validatedBody,
  };

  const admin = createSupabaseAdmin();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  const { data, error } = await admin
    .from("organizer_ai_proposals")
    .insert({
      tenant_id: tenantId,
      user_id: ctx.userId,
      conversation_id: ctx.conversationId || null,
      action_type: "save_knowledge_note",
      title,
      description,
      parameters,
      required_role: "manager",
      status: "pending",
      expires_at: expiresAt,
    })
    .select("id")
    .single();

  if (error || !data) {
    logToolInvocation(ctx, null, "proposeKnowledgeNote", args, "allowed", "error", 0, error?.message);
    throw new Error(`Failed to store proposal: ${error?.message || "unknown error"}`);
  }

  logToolInvocation(ctx, null, "proposeKnowledgeNote", args, "allowed", "success", 1);
  return {
    proposalId: data.id,
    actionType: "save_knowledge_note",
    title,
    description,
    parameters,
    requiredRole: "manager",
    status: "pending",
    expiresAt,
  };
}

/**
 * Commit 15a: deterministic counterpart to proposeKnowledgeNote for the
 * ask-first conversational-note flow. Called DIRECTLY by the engine --
 * never through the model/tool-call loop, never offered to the model as
 * a tool -- after the owner has explicitly confirmed ("yes") a candidate
 * sentence the engine itself detected, recovered, and re-validated
 * (empty-content / forbidden-intent / length) before calling this.
 *
 * Unlike proposeKnowledgeNote, there is no model-supplied title and no
 * owner directive to extract from: `body` is already the final, verbatim
 * candidate text to store, supplied by the caller -- this function does
 * not re-derive it from ctx.activeUserPrompt (the current "yes" message
 * is not the note text; the caller already resolved that separately).
 * The title is deterministically derived from `body` itself (truncated
 * the same way the stored `description` already is below), since no
 * model call produced one.
 */
export async function proposeKnowledgeNoteFromStatement(
  ctx: TenantToolContext,
  body: string
): Promise<ActionProposalResult> {
  const tenantId = requireToolContext(ctx, "proposeKnowledgeNoteFromStatement", { body });

  if (!SAVE_KNOWLEDGE_NOTE_ACTION.minimumRole.includes(ctx.role)) {
    logToolInvocation(ctx, null, "proposeKnowledgeNoteFromStatement", { body }, "denied", "error", 0, "Insufficient role for proposing knowledge note");
    throw new Error("Permission denied: proposing knowledge notes requires manager, admin, or owner role.");
  }

  await assertWritesAllowed(ctx);

  const rawTitle =
    body.length > NOTE_TITLE_MAX_LENGTH ? `${body.slice(0, NOTE_TITLE_MAX_LENGTH - 3)}...` : body;

  const validatedTitle = await SAVE_KNOWLEDGE_NOTE_ACTION.fields.title.validate(rawTitle, ctx);
  const validatedBody = await SAVE_KNOWLEDGE_NOTE_ACTION.fields.body.validate(body, ctx);

  const title = `Save Knowledge Note: ${validatedTitle}`;
  const description = validatedBody.length > 120 ? `${validatedBody.slice(0, 117)}...` : validatedBody;
  const parameters = {
    title: validatedTitle,
    body: validatedBody,
  };

  const admin = createSupabaseAdmin();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  const { data, error } = await admin
    .from("organizer_ai_proposals")
    .insert({
      tenant_id: tenantId,
      user_id: ctx.userId,
      conversation_id: ctx.conversationId || null,
      action_type: "save_knowledge_note",
      title,
      description,
      parameters,
      required_role: "manager",
      status: "pending",
      expires_at: expiresAt,
    })
    .select("id")
    .single();

  if (error || !data) {
    logToolInvocation(ctx, null, "proposeKnowledgeNoteFromStatement", { body }, "allowed", "error", 0, error?.message);
    throw new Error(`Failed to store proposal: ${error?.message || "unknown error"}`);
  }

  logToolInvocation(ctx, null, "proposeKnowledgeNoteFromStatement", { body }, "allowed", "success", 1);
  return {
    proposalId: data.id,
    actionType: "save_knowledge_note",
    title,
    description,
    parameters,
    requiredRole: "manager",
    status: "pending",
    expiresAt,
  };
}

export function isExplicitHoursInstruction(prompt: string): boolean {
  if (!prompt || typeof prompt !== "string") return false;
  const p = prompt.trim().toLowerCase();
  if (!p || p.endsWith("?")) return false;

  // Inquiry phrasing is never an instruction to change hours.
  if (
    /^(?:what|when|where|are|is|do|does|can\s+you\s+(?:tell|show|check)|could\s+you\s+(?:tell|show|check)|show\s+me|tell\s+me|list|check|any)\b/.test(
      p
    )
  ) {
    return false;
  }

  const polite = "(?:(?:please|can\\s+you|could\\s+you)[,:]?\\s+)*";
  const dayWord =
    "(?:mon|tue|wed|thu|fri|sat|sun)(?:day)?|monday|tuesday|wednesday|thursday|friday|saturday|sunday";

  return (
    new RegExp(
      `^${polite}(?:set|change|update|adjust|make|store|save|put|move)\\b[\\s\\S]*\\b(?:hours?|opening|closing|open|close|closed)\\b`,
      "i"
    ).test(p) ||
    new RegExp(`^${polite}(?:open|close)\\s+(?:at|from|on|by)\\b`, "i").test(p) ||
    new RegExp(
      `^${polite}(?:set|change|update|adjust|make)\\s+(?:our\\s+|the\\s+)?(?:${dayWord})\\b`,
      "i"
    ).test(p) ||
    new RegExp(
      `^${polite}(?:our|the)\\s+(?:new\\s+)?(?:opening\\s+)?hours\\s+(?:are|will\\s+be|should\\s+be)\\b`,
      "i"
    ).test(p) ||
    /^(?:from\s+now\s+on|going\s+forward)[,:]?\s+[\s\S]*\b(?:hours?|open|close|closed)\b/.test(p)
  );
}

const HOURS_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateProposedHours(
  raw: unknown
): { valid: true; hours: ContentHours } | { valid: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Opening hours must be an object keyed by day." };
  }
  const input = raw as Record<string, unknown>;
  let provided = 0;

  for (const day of HOURS_DAY_KEYS) {
    if (!(day in input)) continue;
    provided++;
    const slot = input[day];
    if (!slot || typeof slot !== "object" || Array.isArray(slot)) {
      return { valid: false, error: `Invalid hours for ${day}.` };
    }
    const daySlot = slot as Record<string, unknown>;
    if (daySlot.closed === true) continue;
    if (
      typeof daySlot.open !== "string" ||
      typeof daySlot.close !== "string" ||
      !HOURS_TIME_RE.test(daySlot.open) ||
      !HOURS_TIME_RE.test(daySlot.close)
    ) {
      return {
        valid: false,
        error: `Invalid opening or closing time for ${day}. Use 24-hour HH:MM.`,
      };
    }
  }

  if (provided === 0) {
    return { valid: false, error: "Provide hours for at least one day." };
  }

  const normalized = normalizeHours(input);
  if (!normalized) {
    return { valid: false, error: "Opening hours are invalid." };
  }
  return { valid: true, hours: normalized };
}

export async function proposeStoreHours(
  ctx: TenantToolContext,
  args: Record<string, unknown>
): Promise<ActionProposalResult> {
  const tenantId = requireToolContext(ctx, "proposeStoreHours", args);

  // Ported onto the registry: minimumRole comes from STORE_HOURS_UPDATE_ACTION, which
  // is ENTITY_ROLES_MANAGE — same value, same behavior.
  if (!STORE_HOURS_UPDATE_ACTION.minimumRole.includes(ctx.role)) {
    logToolInvocation(
      ctx,
      null,
      "proposeStoreHours",
      args,
      "denied",
      "error",
      0,
      "Insufficient role for proposing opening-hours update"
    );
    throw new Error(
      "Permission denied: changing opening hours requires manager, admin, or owner role."
    );
  }

  await assertWritesAllowed(ctx);

  const admin = createSupabaseAdmin();
  const { data: website, error: websiteError } = await admin
    .from("tenant_websites")
    .select("id")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (websiteError || !website) {
    logToolInvocation(
      ctx,
      null,
      "proposeStoreHours",
      args,
      "denied",
      "error",
      0,
      "Business has no website or opening-hours record"
    );
    throw new Error(
      "This business does not have a website or opening-hours record, so opening hours cannot be changed here."
    );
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
  const previousHours = normalizeHours(liveDoc.hours) ?? null;
  const openDays = HOURS_DAY_KEYS.filter((day) => {
    const entry = (previousHours as Record<string, unknown> | null)?.[day] as
      | { open?: string; close?: string; closed?: boolean }
      | undefined;
    return Boolean(entry && !entry.closed && entry.open && entry.close);
  });

  // The model's own args are never trusted for WHICH day/time to change — only the owner's
  // words (current message, plus the prior owner message for follow-ups like "yes, do it")
  // are. If the parser cannot derive a complete instruction from those words, no proposal is
  // created, regardless of what the model passed in args.
  const intent = parseHoursIntent(
    ctx.activeUserPrompt || "",
    ctx.lastOwnerMessage,
    openDays,
    ctx.lastAssistantMessage
  );

  if (intent.kind === "cancel") {
    logToolInvocation(ctx, null, "proposeStoreHours", args, "denied", "error", 0, "Owner asked to cancel, not change, hours");
    throw new Error("To cancel a pending change, use the Dismiss button on the proposal card.");
  }
  if (intent.kind === "ask") {
    logToolInvocation(ctx, null, "proposeStoreHours", args, "denied", "error", 0, "Instruction incomplete: " + intent.question);
    throw new Error(intent.question);
  }
  if (intent.kind === "none") {
    logToolInvocation(ctx, null, "proposeStoreHours", args, "denied", "error", 0, "No hours instruction found in the owner's words");
    throw new Error(
      "I didn't catch a specific opening-hours instruction in that message — tell me the day and time, e.g. \"close Sundays at 6pm\"."
    );
  }

  const changedHours = intent.changedHours as ContentHours;

  // Build preview of before/after for changed days, e.g. "Monday: 9:00 AM–11:00 PM → 9:00 AM–5:00 PM".
  const lines: string[] = [];
  for (const day of HOURS_DAY_KEYS) {
    if (!(day in changedHours)) continue;
    const from = (previousHours as Record<string, unknown> | null)?.[day] as
      | { open?: string; close?: string; closed?: boolean }
      | null
      | undefined;
    const to = (changedHours as Record<string, unknown>)[day] as
      | { open?: string; close?: string; closed?: boolean }
      | undefined;
    lines.push(`${HOURS_DAY_FULL_NAMES[day]}: ${formatDayRangeForSummary(from)} → ${formatDayRangeForSummary(to)}`);
  }
  const summary = lines.join("; ");

  const title = "Update Opening Hours";
  const description = `Proposed changes: ${summary}`;
  const parameters = {
    changedHours,
    previousHoursSnapshot: previousHours ?? null,
    summary,
  };

  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from("organizer_ai_proposals")
    .insert({
      tenant_id: tenantId,
      user_id: ctx.userId,
      conversation_id: ctx.conversationId || null,
      action_type: "store_hours_update",
      title,
      description,
      parameters,
      required_role: "manager",
      status: "pending",
      expires_at: expiresAt,
    })
    .select("id")
    .single();

  if (error || !data) {
    logToolInvocation(ctx, null, "proposeStoreHours", args, "allowed", "error", 0, error?.message);
    throw new Error(`Failed to store proposal: ${error?.message || "unknown error"}`);
  }

  logToolInvocation(ctx, null, "proposeStoreHours", args, "allowed", "success", 1);
  return {
    proposalId: data.id,
    actionType: "store_hours_update",
    title,
    description,
    parameters,
    requiredRole: "manager",
    status: "pending",
    expiresAt,
  };
}

export async function draftProductDescription(
  ctx: TenantToolContext,
  args: { productName: string; keyFeatures?: string[]; tone?: string }
): Promise<Record<string, unknown>> {
  requireToolContext(ctx, "draftProductDescription", args);
  const name = String(args.productName || "Product").trim();
  const features = Array.isArray(args.keyFeatures) ? args.keyFeatures.filter(Boolean) : [];
  const tone = args.tone || "compelling and clear";

  const draft = [
    `**${name}**`,
    features.length > 0 ? `Key Highlights:\n${features.map((f) => `- ${f}`).join("\n")}` : "",
    `Tone: ${tone}`,
    `Suggested Copy: Experience the quality and craft of our ${name}. Carefully prepared and made to satisfy.`,
  ]
    .filter(Boolean)
    .join("\n\n");

  logToolInvocation(ctx, null, "draftProductDescription", args, "allowed", "success", 1);
  return { draftText: draft, productName: name };
}

export async function draftSocialPost(
  ctx: TenantToolContext,
  args: { topic: string; platform?: string; promoDetails?: string }
): Promise<Record<string, unknown>> {
  requireToolContext(ctx, "draftSocialPost", args);
  const topic = String(args.topic || "").trim();
  const platform = args.platform || "general";
  const promo = args.promoDetails ? `\n\nOffer: ${args.promoDetails}` : "";

  let post = `✨ ${topic}! We're thrilled to share this with our community.${promo}\n\nVisit us today or check our website for details! #localbusiness #community`;
  if (platform === "twitter") {
    post = `✨ ${topic}! ${args.promoDetails || "Check our website for full details."} 🚀 #community`;
  }

  logToolInvocation(ctx, null, "draftSocialPost", args, "allowed", "success", 1);
  return { postText: post, platform };
}

export async function draftAnnouncement(
  ctx: TenantToolContext,
  args: { headline: string; details: string }
): Promise<Record<string, unknown>> {
  requireToolContext(ctx, "draftAnnouncement", args);
  const headline = String(args.headline || "").trim();
  const details = String(args.details || "").trim();

  const announcement = `📢 **${headline}**\n\n${details}\n\nThank you for your continued support!`;

  logToolInvocation(ctx, null, "draftAnnouncement", args, "allowed", "success", 1);
  return { announcementText: announcement, headline };
}

export function formatVehicleName(
  make?: string | null,
  model?: string | null,
  year?: number | null
): string {
  const m = (make || "").trim();
  const mod = (model || "").trim();
  let full = mod;
  if (!mod) {
    full = m || "Vehicle";
  } else if (!m) {
    full = mod;
  } else if (mod.toLowerCase().startsWith(m.toLowerCase())) {
    full = mod;
  } else {
    full = `${m} ${mod}`;
  }
  return year ? `${full} (${year})` : full;
}

export async function listVehicles(
  ctx: TenantToolContext,
  args: { status?: string; categoryId?: string; limit?: number } = {}
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "listVehicles", args);
  const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 50);
  const admin = createSupabaseAdmin();

  let query = admin
    .from("vehicles")
    .select(
      `
      id,
      make,
      model,
      year,
      license_plate,
      fuel_type,
      status,
      is_active,
      category:vehicle_categories(id, name)
    `,
      { count: "exact" }
    )
    .eq("organizer_id", tenantId)
    .order("created_at", { ascending: false });

  if (args.status && typeof args.status === "string" && args.status.trim()) {
    query = query.eq("status", args.status.trim());
  }
  if (args.categoryId && typeof args.categoryId === "string" && args.categoryId.trim()) {
    query = query.eq("category_id", args.categoryId.trim());
  }

  query = query.limit(limit);

  const { data, count, error } = await query;

  if (error) {
    logToolInvocation(ctx, null, "listVehicles", args, "allowed", "error", 0, error.message);
    throw new Error(`Failed to list vehicles: ${error.message}`);
  }

  const vehicles = (data || []).map((v: any) => {
    const rawPlate = String(v.license_plate || "").trim();
    const plateSafe = rawPlate.length > 4 ? `***${rawPlate.slice(-4)}` : rawPlate;
    const catName = v.category?.name || "Standard";
    const displayName = formatVehicleName(v.make, v.model, v.year);

    return {
      id: v.id,
      name: displayName,
      make: v.make,
      model: v.model,
      year: v.year,
      category: catName,
      status: v.status || "available",
      fuelType: v.fuel_type || "gasoline",
      plateSafe,
    };
  });

  const countsByStatus: Record<string, number> = {
    available: 0,
    rented: 0,
    maintenance: 0,
    out_of_service: 0,
  };
  const countsByCategory: Record<string, number> = {};

  for (const v of vehicles) {
    if (v.status in countsByStatus) {
      countsByStatus[v.status]++;
    }
    countsByCategory[v.category] = (countsByCategory[v.category] || 0) + 1;
  }

  const screened = screenToolResult("listVehicles", vehicles as object[], "summary");
  logToolInvocation(ctx, null, "listVehicles", args, "allowed", "success", screened.length);

  return {
    totalCount: count ?? vehicles.length,
    returnedCount: screened.length,
    countsByStatus,
    countsByCategory,
    vehicles: screened,
  };
}

export async function getFleetSummary(
  ctx: TenantToolContext,
  args: { businessId?: string } = {}
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "getFleetSummary", args);
  const admin = createSupabaseAdmin();

  let query = admin
    .from("vehicles")
    .select("id, status, is_active, category:vehicle_categories(id, name)")
    .eq("organizer_id", tenantId);

  if (args.businessId && typeof args.businessId === "string" && args.businessId.trim()) {
    query = query.eq("business_id", args.businessId.trim());
  }

  const { data, error } = await query;

  if (error) {
    logToolInvocation(ctx, null, "getFleetSummary", args, "allowed", "error", 0, error.message);
    throw new Error(`Failed to load fleet summary: ${error.message}`);
  }

  const rows = (data || []) as any[];
  let available = 0;
  let inUse = 0;
  let inMaintenance = 0;
  let outOfService = 0;
  const byCategory: Record<string, { total: number; available: number }> = {};

  for (const row of rows) {
    const st = row.status || "available";
    if (st === "available") available++;
    else if (st === "rented") inUse++;
    else if (st === "maintenance") inMaintenance++;
    else if (st === "out_of_service") outOfService++;

    const catName = row.category?.name || "Standard";
    if (!byCategory[catName]) {
      byCategory[catName] = { total: 0, available: 0 };
    }
    byCategory[catName].total++;
    if (st === "available") {
      byCategory[catName].available++;
    }
  }

  const summary = {
    totalVehicles: rows.length,
    available,
    inUse,
    inMaintenance,
    outOfService,
    categoriesCount: Object.keys(byCategory).length,
    byCategory,
  };

  logToolInvocation(ctx, null, "getFleetSummary", args, "allowed", "success", rows.length);
  return summary;
}

export async function listUpcomingRentalBookings(
  ctx: TenantToolContext,
  args: { status?: string; limit?: number } = {}
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "listUpcomingRentalBookings", args);
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 30);
  const admin = createSupabaseAdmin();
  const nowIso = new Date().toISOString();

  let query = admin
    .from("rental_bookings")
    .select(
      `
      id,
      booking_number,
      starts_at,
      ends_at,
      status,
      rental_amount,
      snapshot_currency,
      customer_name,
      vehicle:vehicles(make, model, year, license_plate),
      category:vehicle_categories(name)
    `,
      { count: "exact" }
    )
    .eq("organizer_id", tenantId)
    .gte("ends_at", nowIso)
    .order("starts_at", { ascending: true })
    .limit(limit);

  if (args.status && typeof args.status === "string" && args.status.trim()) {
    query = query.eq("status", args.status.trim());
  } else {
    query = query.in("status", ["confirmed", "active", "pending"]);
  }

  const { data, count, error } = await query;

  if (error) {
    logToolInvocation(ctx, null, "listUpcomingRentalBookings", args, "allowed", "error", 0, error.message);
    throw new Error(`Failed to load rental bookings: ${error.message}`);
  }

  const bookings = (data || []).map((b: any) => {
    let vehicleDesc: string | null = null;
    if (b.vehicle) {
      const rawPlate = String(b.vehicle.license_plate || "").trim();
      const plateSafe = rawPlate.length > 4 ? `***${rawPlate.slice(-4)}` : rawPlate;
      const vehName = formatVehicleName(b.vehicle.make, b.vehicle.model, b.vehicle.year);
      vehicleDesc = `${vehName} [${plateSafe}]`;
    }

    const startsAtDate = new Date(b.starts_at);
    const now = new Date();
    const isStarted = startsAtDate.getTime() <= now.getTime();
    const timeframe = isStarted ? "in progress" : "upcoming";
    const statusLabel = isStarted && (b.status === "confirmed" || b.status === "active") ? "in progress" : b.status;

    return {
      id: b.id,
      bookingNumber: b.booking_number,
      startsAt: b.starts_at,
      endsAt: b.ends_at,
      status: b.status,
      timeframe,
      statusLabel,
      customerName: maskName(b.customer_name),
      categoryName: b.category?.name || "Standard",
      vehicle: vehicleDesc,
      rentalAmount: Number(b.rental_amount) || 0,
      currency: b.snapshot_currency || "USD",
    };
  });

  const screened = screenToolResult("listUpcomingRentalBookings", bookings as object[], "summary");
  logToolInvocation(ctx, null, "listUpcomingRentalBookings", args, "allowed", "success", screened.length);

  return {
    totalCount: count ?? bookings.length,
    returnedCount: screened.length,
    bookings: screened,
  };
}

function resolveDateRange(
  period?: string,
  startDate?: string,
  endDate?: string
): { startIso?: string; endIso?: string } {
  const now = new Date();
  if (period === "this_month" || (!period && !startDate)) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
    return { startIso: start.toISOString(), endIso: now.toISOString() };
  }
  if (period === "last_month") {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999));
    return { startIso: start.toISOString(), endIso: end.toISOString() };
  }
  if (period === "custom" || startDate) {
    const startIso = startDate ? new Date(startDate).toISOString() : undefined;
    const endIso = endDate ? new Date(endDate).toISOString() : now.toISOString();
    return { startIso, endIso };
  }
  return {};
}

// Terminal statuses where uncollected balances are not actionable as standard receivables
const VOID_STATUSES = new Set(["cancelled", "expired"]);

export async function getRevenueSummary(
  ctx: TenantToolContext,
  args: { period?: string; startDate?: string; endDate?: string } = {}
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "getRevenueSummary", args);
  const admin = createSupabaseAdmin();
  const caps =
    ctx?.capabilities ??
    (await loadOrganizerCapabilities(tenantId, admin));

  // We always filter on created_at (the booking/order creation date), not payment date.
  // The result includes a dateField annotation so the assistant can be transparent with the user.
  const { startIso, endIso } = resolveDateRange(args.period, args.startDate, args.endDate);
  const dateField = "created_at";

  let totalPaid = 0;
  let totalRefunded = 0;
  // Outstanding = unpaid balances on actionable bookings (confirmed, active, pending, completed)
  let totalOutstanding = 0;
  // Voided = uncollected balances on cancelled/expired bookings (not outstanding)
  let totalVoided = 0;
  // No-show = uncollected balances on no-show bookings (tracked separately for fee recovery)
  let totalNoShow = 0;

  // Needs attention = cancelled bookings with funds already collected (paid or partially_paid)
  // Not called a refund unless an actual refund record exists
  let needsAttentionAmount = 0;
  let needsAttentionCount = 0;

  // Completed bookings awaiting payment (owed finished rentals)
  let completedOutstandingAmount = 0;
  let completedOutstandingCount = 0;

  let paidCount = 0;
  let refundedCount = 0;
  let outstandingCount = 0;
  let voidedCount = 0;
  let noShowCount = 0;
  let currency = "USD";

  // Breakdown of outstanding by booking status (e.g. pending, confirmed, active, completed)
  const outstandingByStatus: Record<string, number> = {};

  let unrecordedPartiallyPaidCount = 0;
  const unrecordedPartiallyPaidBookings: string[] = [];

  if (caps.hasRentals) {
    let query = admin
      .from("rental_bookings")
      .select("id, booking_number, rental_amount, snapshot_currency, payment_status, status, created_at")
      .eq("organizer_id", tenantId);

    if (startIso) query = query.gte(dateField, startIso);
    if (endIso) query = query.lte(dateField, endIso);

    const { data, error } = await query;
    if (error) {
      logToolInvocation(ctx, null, "getRevenueSummary", args, "allowed", "error", 0, error.message);
      throw new Error(`Failed to load rental revenue summary: ${error.message}`);
    }

    // Query applied payments from rental_payments table (the authoritative payments ledger)
    const paymentsByBooking = new Map<string, number>();
    const bookingsWithPayments = new Set<string>();
    try {
      const { data: payRows } = await admin
        .from("rental_payments")
        .select("booking_id, amount, direction, kind, applied")
        .eq("organizer_id", tenantId)
        .eq("applied", true);

      if (payRows) {
        for (const pr of payRows as any[]) {
          if (!pr.booking_id) continue;
          bookingsWithPayments.add(pr.booking_id);
          const cur = paymentsByBooking.get(pr.booking_id) || 0;
          const amt = Number(pr.amount) || 0;
          if (
            pr.direction === "credit" &&
            (!pr.kind || pr.kind === "rental_charge" || pr.kind === "advance" || pr.kind === "balance")
          ) {
            paymentsByBooking.set(pr.booking_id, cur + amt);
          } else if (pr.direction === "debit" || pr.kind === "refund") {
            paymentsByBooking.set(pr.booking_id, cur - amt);
          }
        }
      }
    } catch {
      // Table may not exist or not be mocked in unit test contexts
    }

    for (const b of (data || []) as any[]) {
      const amt = Number(b.rental_amount) || 0;
      if (b.snapshot_currency) currency = b.snapshot_currency;
      const ps = (b.payment_status || "unpaid").toLowerCase();
      const bookingStatus = (b.status || "pending").toLowerCase();

      // Real source of money collected per booking is the rental_payments table (column: amount).
      // Never use amount_due_online (advance online deposit requirement, not collected money).
      const hasRecord = bookingsWithPayments.has(b.id);
      const ledgerPaid = paymentsByBooking.get(b.id);

      if (ps === "paid") {
        totalPaid += amt;
        paidCount++;

        // Cancelled booking with money collected needs attention (not a refund unless refund record exists)
        if (bookingStatus === "cancelled") {
          needsAttentionCount++;
          needsAttentionAmount += amt;
        }
      } else if (ps === "refunded") {
        totalRefunded += amt;
        refundedCount++;
      } else if (ps === "partially_paid") {
        if (!hasRecord || ledgerPaid === undefined || ledgerPaid <= 0) {
          // No reliable payment record in rental_payments table:
          // Do NOT guess 0, amount_due_online, or any arbitrary amount!
          unrecordedPartiallyPaidCount++;
          unrecordedPartiallyPaidBookings.push(b.booking_number || b.id);
        } else {
          const paidSoFar = Math.max(0, Math.round(ledgerPaid * 100) / 100);
          // Compute balance = rental_amount - paidSoFar
          const balance = Math.max(0, Math.round((amt - paidSoFar) * 100) / 100);

          // Collected part counts toward revenue
          if (paidSoFar > 0) {
            totalPaid += paidSoFar;
            paidCount++;
          }

          if (bookingStatus === "cancelled") {
            // Cancelled booking with collected money needs attention
            if (paidSoFar > 0) {
              needsAttentionCount++;
              needsAttentionAmount += paidSoFar;
            }
            // The uncollected balance is voided
            if (balance > 0) {
              totalVoided += balance;
              voidedCount++;
            }
          } else if (bookingStatus === "expired") {
            if (balance > 0) {
              totalVoided += balance;
              voidedCount++;
            }
          } else if (bookingStatus === "no_show") {
            if (balance > 0) {
              totalNoShow += balance;
              noShowCount++;
            }
          } else {
            // Actionable status: pending, confirmed, active, completed
            if (balance > 0) {
              totalOutstanding += balance;
              outstandingCount++;
              outstandingByStatus[bookingStatus] = (outstandingByStatus[bookingStatus] ?? 0) + balance;

              if (bookingStatus === "completed") {
                completedOutstandingCount++;
                completedOutstandingAmount += balance;
              }
            }
          }
        }
      } else {
        // Full unpaid
        if (bookingStatus === "no_show") {
          totalNoShow += amt;
          noShowCount++;
        } else if (VOID_STATUSES.has(bookingStatus)) {
          totalVoided += amt;
          voidedCount++;
        } else {
          // Actionable status: pending, confirmed, active, completed
          totalOutstanding += amt;
          outstandingCount++;
          outstandingByStatus[bookingStatus] = (outstandingByStatus[bookingStatus] ?? 0) + amt;

          if (bookingStatus === "completed") {
            completedOutstandingCount++;
            completedOutstandingAmount += amt;
          }
        }
      }
    }
  }

  if (caps.hasProducts || caps.hasMenu || (!caps.hasRentals && !caps.hasProducts && !caps.hasMenu)) {
    let query = admin
      .from("orders")
      .select("total_amount, currency, payment_status, status, created_at")
      .eq("organizer_id", tenantId);

    if (startIso) query = query.gte(dateField, startIso);
    if (endIso) query = query.lte(dateField, endIso);

    const { data, error } = await query;
    if (error) {
      logToolInvocation(ctx, null, "getRevenueSummary", args, "allowed", "error", 0, error.message);
      throw new Error(`Failed to load orders revenue summary: ${error.message}`);
    }

    for (const o of (data || []) as any[]) {
      const amt = Number(o.total_amount) || 0;
      if (o.currency) currency = o.currency;
      const ps = (o.payment_status || "unpaid").toLowerCase();
      const orderStatus = (o.status || "pending").toLowerCase();

      if (ps === "paid") {
        totalPaid += amt;
        paidCount++;

        if (orderStatus === "cancelled") {
          needsAttentionCount++;
          needsAttentionAmount += amt;
        }
      } else if (ps === "refunded") {
        totalRefunded += amt;
        refundedCount++;
      } else {
        const isVoided = orderStatus === "cancelled";
        if (isVoided) {
          totalVoided += amt;
          voidedCount++;
        } else {
          totalOutstanding += amt;
          outstandingCount++;
          outstandingByStatus[orderStatus] = (outstandingByStatus[orderStatus] ?? 0) + amt;

          if (orderStatus === "completed") {
            completedOutstandingCount++;
            completedOutstandingAmount += amt;
          }
        }
      }
    }
  }

  const totalTransactions = paidCount + refundedCount + outstandingCount + voidedCount + noShowCount;
  const averageTransactionValue =
    paidCount > 0 ? Math.round((totalPaid / paidCount) * 100) / 100 : 0;

  // Round all outstanding breakdown values
  const outstandingByStatusRounded: Record<string, number> = {};
  for (const [k, v] of Object.entries(outstandingByStatus)) {
    outstandingByStatusRounded[k] = Math.round(v * 100) / 100;
  }

  const summary = {
    period: args.period || "this_month",
    // The model MUST tell the user which date field is used for filtering
    dateField,
    dateFieldNote: `Filtered on ${dateField} (booking/order creation date)`,
    dateRange: { start: startIso || "all_time", end: endIso || "all_time" },
    currency,
    // Revenue earned (paid bookings + paid portion of partially_paid)
    totalRevenue: Math.round(totalPaid * 100) / 100,
    // Refunded amounts
    totalRefunded: Math.round(totalRefunded * 100) / 100,
    // Outstanding = unpaid balance on actionable bookings (confirmed, active, pending, completed)
    totalOutstanding: Math.round(totalOutstanding * 100) / 100,
    // Completed rentals with unpaid or partially paid status (finished rentals owed payment)
    completedOutstanding: {
      count: completedOutstandingCount,
      amount: Math.round(completedOutstandingAmount * 100) / 100,
    },
    // Voided = uncollected balance on cancelled/expired bookings — excluded from outstanding
    totalVoided: Math.round(totalVoided * 100) / 100,
    // No-show bookings reported separately from cancelled/expired because no-show fees may apply
    noShow: {
      count: noShowCount,
      amount: Math.round(totalNoShow * 100) / 100,
    },
    // Needs attention = cancelled bookings with money collected (paid or partially_paid) requiring review
    // Not called a refund unless a refund record exists
    needsAttention: {
      count: needsAttentionCount,
      amount: Math.round(needsAttentionAmount * 100) / 100,
    },
    transactionCount: totalTransactions,
    averageTransactionValue,
    countsByPaymentStatus: {
      paid: paidCount,
      refunded: refundedCount,
      outstanding: outstandingCount,
      voided: voidedCount,
      no_show: noShowCount,
    },
    // Breakdown of outstanding by booking/order status (e.g. pending, confirmed, active, completed)
    outstandingByBookingStatus: outstandingByStatusRounded,
    // When partially paid bookings lack records in rental_payments table:
    paymentAmountsNotRecorded: unrecordedPartiallyPaidCount > 0,
    unrecordedPartiallyPaid: {
      count: unrecordedPartiallyPaidCount,
      bookingNumbers: unrecordedPartiallyPaidBookings,
      note:
        unrecordedPartiallyPaidCount > 0
          ? `payment amounts not recorded for ${unrecordedPartiallyPaidCount} partially paid booking(s) (${unrecordedPartiallyPaidBookings.join(", ")})`
          : null,
    },
  };

  logToolInvocation(ctx, null, "getRevenueSummary", args, "allowed", "success", totalTransactions);
  return summary;
}

export async function listPaymentsAndRefunds(
  ctx: TenantToolContext,
  args: { status?: string; limit?: number } = {}
): Promise<Record<string, unknown>> {
  const tenantId = requireToolContext(ctx, "listPaymentsAndRefunds", args);
  const admin = createSupabaseAdmin();
  const caps =
    ctx?.capabilities ??
    (await loadOrganizerCapabilities(tenantId, admin));

  const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 50);
  const statusFilter = args.status && args.status !== "all" ? args.status.toLowerCase() : null;

  const records: Array<Record<string, unknown>> = [];

  if (caps.hasRentals) {
    let query = admin
      .from("rental_bookings")
      .select(
        "id, booking_number, rental_amount, snapshot_currency, payment_status, deposit_status, status, customer_name, created_at"
      )
      .eq("organizer_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (statusFilter) {
      query = query.eq("payment_status", statusFilter);
    }

    const { data, error } = await query;
    if (error) {
      logToolInvocation(ctx, null, "listPaymentsAndRefunds", args, "allowed", "error", 0, error.message);
      throw new Error(`Failed to load rental payments: ${error.message}`);
    }

    // Query rental_payments table (the authoritative payments ledger) for applied amounts
    const paymentsByBooking = new Map<string, number>();
    const bookingsWithPayments = new Set<string>();
    try {
      const { data: payRows } = await admin
        .from("rental_payments")
        .select("booking_id, amount, direction, kind, applied")
        .eq("organizer_id", tenantId)
        .eq("applied", true);

      if (payRows) {
        for (const pr of payRows as any[]) {
          if (!pr.booking_id) continue;
          bookingsWithPayments.add(pr.booking_id);
          const cur = paymentsByBooking.get(pr.booking_id) || 0;
          const amt = Number(pr.amount) || 0;
          if (
            pr.direction === "credit" &&
            (!pr.kind || pr.kind === "rental_charge" || pr.kind === "advance" || pr.kind === "balance")
          ) {
            paymentsByBooking.set(pr.booking_id, cur + amt);
          } else if (pr.direction === "debit" || pr.kind === "refund") {
            paymentsByBooking.set(pr.booking_id, cur - amt);
          }
        }
      }
    } catch {
      // Table may not exist or query failed
    }

    for (const b of (data || []) as any[]) {
      const amt = Number(b.rental_amount) || 0;
      const ps = (b.payment_status || "unpaid").toLowerCase();
      const hasRecord = bookingsWithPayments.has(b.id);
      const ledgerPaid = paymentsByBooking.get(b.id);

      let paidAmount: number | string = 0;
      if (hasRecord && ledgerPaid !== undefined && ledgerPaid > 0) {
        paidAmount = Math.max(0, Math.round(ledgerPaid * 100) / 100);
      } else if (ps === "paid") {
        paidAmount = amt;
      } else if (ps === "partially_paid") {
        paidAmount = "payment amounts not recorded";
      } else {
        paidAmount = 0;
      }

      records.push({
        id: b.id,
        referenceNumber: b.booking_number,
        transactionType: "rental_booking",
        amount: amt,
        paidAmount,
        currency: b.snapshot_currency || "USD",
        paymentStatus: b.payment_status || "unpaid",
        depositStatus: b.deposit_status || "none",
        status: b.status,
        customerName: maskName(b.customer_name),
        createdAt: b.created_at,
      });
    }
  }

  if (caps.hasProducts || caps.hasMenu || (!caps.hasRentals && !caps.hasProducts && !caps.hasMenu)) {
    let query = admin
      .from("orders")
      .select("id, order_number, total_amount, currency, payment_status, status, customer_name, created_at")
      .eq("organizer_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (statusFilter) {
      query = query.eq("payment_status", statusFilter);
    }

    const { data, error } = await query;
    if (error) {
      logToolInvocation(ctx, null, "listPaymentsAndRefunds", args, "allowed", "error", 0, error.message);
      throw new Error(`Failed to load orders payments: ${error.message}`);
    }

    for (const o of (data || []) as any[]) {
      const orderTotal = Number(o.total_amount) || 0;
      const orderPs = (o.payment_status || "unpaid").toLowerCase();
      const orderPaidAmount: number | string =
        orderPs === "paid"
          ? orderTotal
          : orderPs === "partially_paid"
            ? "payment amounts not recorded"
            : 0;

      records.push({
        id: o.id,
        referenceNumber: o.order_number,
        transactionType: "order",
        amount: orderTotal,
        paidAmount: orderPaidAmount,
        currency: o.currency || "USD",
        paymentStatus: o.payment_status || "unpaid",
        status: o.status,
        customerName: maskName(o.customer_name),
        createdAt: o.created_at,
      });
    }
  }

  records.sort((a, b) => new Date(String(b.createdAt)).getTime() - new Date(String(a.createdAt)).getTime());
  const sliced = records.slice(0, limit);

  const screened = screenToolResult("listPaymentsAndRefunds", sliced as object[], "summary");
  logToolInvocation(ctx, null, "listPaymentsAndRefunds", args, "allowed", "success", screened.length);

  return {
    totalReturned: screened.length,
    statusFilter: statusFilter || "all",
    transactions: screened,
  };
}

// ---------------------------------------------------------------------------
// 3. Central Dispatcher
// ---------------------------------------------------------------------------

export async function executeOrganizerTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: TenantToolContext
): Promise<unknown> {
  const caps =
    ctx?.capabilities ??
    (ctx?.tenantId
      ? await loadOrganizerCapabilities(ctx.tenantId)
      : {
          capabilities: [],
          offerings: [],
          businessTypes: [],
          hasMenu: false,
          hasProducts: false,
          hasServices: false,
          hasRentals: false,
          hasBookingsOrReservations: false,
          hasWebsite: false,
        });

  // Strict capability validation gates (enforced for authenticated tenant context)
  if (ctx && ctx.tenantId) {
    if (toolName === "proposePromoCode" && !caps.hasProducts) {
      logToolInvocation(ctx, null, "proposePromoCode", args, "denied", "error", 0, "Business has no products capability");
      throw new Error("This business does not have a store or products. Promo codes are not applicable.");
    }
    if (toolName === "searchMenu" && !isEntityAvailable(MENU_ITEMS_SEARCH_ENTITY, caps)) {
      logToolInvocation(ctx, null, toolName, args, "denied", "error", 0, "Business has no menu capability");
      throw new Error("This business does not have a food or beverage menu. Menu operations are not applicable.");
    }
    if (toolName === "setMenuItemSoldOut" && !isEntityAvailable(SET_MENU_ITEM_SOLD_OUT_ACTION, caps)) {
      logToolInvocation(ctx, null, toolName, args, "denied", "error", 0, "Business has no menu capability");
      throw new Error("This business does not have a food or beverage menu. Menu operations are not applicable.");
    }
    if (toolName === "proposeStoreHours" && !caps.hasWebsite) {
      logToolInvocation(
        ctx,
        null,
        "proposeStoreHours",
        args,
        "denied",
        "error",
        0,
        "Business has no website or opening-hours record"
      );
      throw new Error(
        "This business does not have a website or opening-hours record, so opening hours cannot be changed here."
      );
    }
    if (
      (toolName === "listVehicles" ||
        toolName === "getFleetSummary" ||
        toolName === "listUpcomingRentalBookings") &&
      !caps.hasRentals
    ) {
      logToolInvocation(ctx, null, toolName, args, "denied", "error", 0, "Business has no rental capability");
      throw new Error("This business does not have rental or fleet capabilities. Rental operations are not applicable.");
    }
    if (toolName === "proposePriceChange") {
      const pArgs = args as { itemType?: string };
      if (pArgs.itemType === "menu_item" && !caps.hasMenu) {
        logToolInvocation(ctx, null, "proposePriceChange", args, "denied", "error", 0, "Business has no menu capability");
        throw new Error("This business does not have a food or beverage menu. Menu price changes are not applicable.");
      }
      if (pArgs.itemType === "product" && !caps.hasProducts) {
        logToolInvocation(ctx, null, "proposePriceChange", args, "denied", "error", 0, "Business has no products capability");
        throw new Error("This business does not have a store or products. Product price changes are not applicable.");
      }
    }
  }

  switch (toolName) {
    case "getBusinessSummary":
      return getBusinessSummary(ctx, args);
    case "getRevenueSummary":
      return getRevenueSummary(ctx, args as { period?: string; startDate?: string; endDate?: string });
    case "listPaymentsAndRefunds":
      return listPaymentsAndRefunds(ctx, args as { status?: string; limit?: number });
    case "listRecentOrders":
      return listRecentOrders(ctx, args as { limit?: number });
    case "searchMenu":
      return searchMenu(ctx, args as { query?: string });
    case "listServicesAndBookings":
      return listServicesAndBookings(ctx, args as { limit?: number });
    case "listVehicles":
      return listVehicles(ctx, args as { status?: string; categoryId?: string; limit?: number });
    case "getFleetSummary":
      return getFleetSummary(ctx, args as { businessId?: string });
    case "listUpcomingRentalBookings":
      return listUpcomingRentalBookings(ctx, args as { status?: string; limit?: number });
    case "setMenuItemSoldOut":
      return setMenuItemSoldOut(ctx, args as { menuItemId: string; isSoldOut: boolean });
    case "list_records":
      return listRecords(ctx, caps, args as { entity?: string; filters?: unknown; dateRange?: unknown; limit?: number });
    case "count_records":
      return countRecords(ctx, caps, args as { entity?: string; filters?: unknown; dateRange?: unknown });
    case "sum_records":
      return sumRecords(ctx, caps, args as { entity?: string; filters?: unknown; dateRange?: unknown });
    case "get_record":
      return getRecord(ctx, caps, args as { entity?: string; id?: string });
    case "proposePromoCode":
      return proposePromoCode(ctx, args as {
        code: string;
        discountType: "percentage" | "fixed_amount";
        discountValue: number;
        minSpend?: number;
        maxUses?: number;
        expiresAt?: string;
      });
    case "proposePriceChange":
      return proposePriceChange(ctx, args as {
        itemType: "menu_item" | "product";
        itemId: string;
        newPrice: number;
      });
    case "proposeKnowledgeNote":
      return proposeKnowledgeNote(ctx, args as { title: string; body: string });
    case "proposeStoreHours":
      return proposeStoreHours(ctx, args as { hours: unknown; today_tag?: string });
    case "draftProductDescription":
      return draftProductDescription(ctx, args as { productName: string; keyFeatures?: string[]; tone?: string });
    case "draftSocialPost":
      return draftSocialPost(ctx, args as { topic: string; platform?: string; promoDetails?: string });
    case "draftAnnouncement":
      return draftAnnouncement(ctx, args as { headline: string; details: string });
    default:
      logToolInvocation(ctx, null, toolName, args, "denied", "error", 0, `Unknown tool: ${toolName}`);
      throw new Error(`Unknown organizer tool: ${toolName}`);
  }
}
