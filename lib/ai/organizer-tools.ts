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
import { ENTITY_ROLES_CONTENT_WRITE, ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";
import { getCapabilitiesForBusinesses } from "@/lib/org-dashboard-modules";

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

export const ORGANIZER_AI_TOOL_DEFINITIONS: AIToolDefinition[] = [
  getBusinessSummaryDefinition,
  listRecentOrdersDefinition,
  searchMenuDefinition,
  listServicesAndBookingsDefinition,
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
    const [menuRes, servRes] = await Promise.all([
      adminClient
        .from("menu_items")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", tenantId),
      adminClient
        .from("services")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", tenantId),
    ]);

    const hasMenuRows = (menuRes?.count ?? 0) > 0;
    const hasServiceRows = (servRes?.count ?? 0) > 0;

    const hasMenu = rawCaps.includes("MENU") || hasMenuRows;
    const hasProducts = rawCaps.includes("PRODUCTS");
    const hasServices = rawCaps.includes("SERVICES") || hasServiceRows;
    const hasRentals =
      rawCaps.includes("VEHICLE_RENTAL") || rawCaps.includes("VEHICLES");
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
    };
  }
}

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
    draftSocialPostDefinition,
    draftAnnouncementDefinition,
  ];

  if (caps.hasMenu) {
    tools.push(searchMenuDefinition);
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
    caps.hasBookingsOrReservations ||
    caps.hasRentals
  ) {
    tools.push(listServicesAndBookingsDefinition);
  }

  if (caps.hasProducts || caps.hasMenu || caps.hasServices) {
    tools.push(draftProductDescriptionDefinition);
  }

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

  const [orgRes, menuRes, ordersRes, productsRes] = await Promise.all([
    admin.from("organizers").select("id, name, slug, status").eq("id", tenantId).maybeSingle(),
    admin.from("menu_items").select("id, is_active, is_sold_out", { count: "exact" }).eq("organizer_id", tenantId),
    admin.from("orders").select("id, total_amount, currency, status", { count: "exact" }).eq("organizer_id", tenantId).limit(50),
    admin.from("products").select("id", { count: "exact" }).eq("business_id", tenantId),
  ]);

  const menuItems = menuRes.data || [];
  const activeMenuItems = menuItems.filter((i) => i.is_active && !i.is_sold_out).length;
  const soldOutMenuItems = menuItems.filter((i) => i.is_sold_out).length;

  const orders = ordersRes.data || [];
  const openOrdersCount = orders.filter((o) => ["pending", "accepted", "preparing"].includes(o.status)).length;
  const completedOrdersCount = orders.filter((o) => o.status === "completed").length;

  const summary = {
    businessName: orgRes.data?.name ?? "Business",
    slug: orgRes.data?.slug ?? "",
    status: orgRes.data?.status ?? "active",
    totalMenuItems: menuRes.count ?? menuItems.length,
    activeMenuItems,
    soldOutMenuItems,
    totalProducts: productsRes.count ?? 0,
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

  let queryBuilder = admin
    .from("menu_items")
    .select("id, name, description, price, is_active, is_sold_out, dietary_tags")
    .eq("organizer_id", tenantId);

  if (args.query && typeof args.query === "string" && args.query.trim()) {
    queryBuilder = queryBuilder.ilike("name", `%${args.query.trim()}%`);
  }

  const { data, error } = await queryBuilder.order("name").limit(30);

  if (error) {
    logToolInvocation(ctx, null, "searchMenu", args, "allowed", "error", 0, error.message);
    throw new Error(`Failed to query menu: ${error.message}`);
  }

  const items = (data || []).map((item) => ({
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
  const tenantId = requireToolContext(ctx, "setMenuItemSoldOut", args);

  // RBAC check: content write role required
  if (!ENTITY_ROLES_CONTENT_WRITE.includes(ctx.role)) {
    logToolInvocation(ctx, null, "setMenuItemSoldOut", args, "denied", "error", 0, "Insufficient role for menu update");
    throw new Error("Permission denied: setting item sold out status requires manager, editor, admin, or owner role.");
  }

  const admin = createSupabaseAdmin();
  const { data: item, error: fetchError } = await admin
    .from("menu_items")
    .select("id, name, is_sold_out")
    .eq("id", args.menuItemId)
    .eq("organizer_id", tenantId)
    .maybeSingle();

  if (fetchError || !item) {
    logToolInvocation(ctx, null, "setMenuItemSoldOut", args, "allowed", "error", 0, "Item not found");
    throw new Error("Menu item not found in this organization.");
  }

  const { error: updateError } = await admin
    .from("menu_items")
    .update({
      is_sold_out: Boolean(args.isSoldOut),
      updated_at: new Date().toISOString(),
    })
    .eq("id", args.menuItemId)
    .eq("organizer_id", tenantId);

  if (updateError) {
    logToolInvocation(ctx, null, "setMenuItemSoldOut", args, "allowed", "error", 0, updateError.message);
    throw new Error(`Failed to update menu item: ${updateError.message}`);
  }

  logToolInvocation(ctx, null, "setMenuItemSoldOut", args, "allowed", "success", 1);
  return {
    success: true,
    menuItemId: item.id,
    itemName: item.name,
    isSoldOut: Boolean(args.isSoldOut),
    message: `Menu item "${item.name}" is now marked as ${args.isSoldOut ? "sold out" : "available"}.`,
  };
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

  if (!ENTITY_ROLES_MANAGE.includes(ctx.role)) {
    logToolInvocation(ctx, null, "proposePromoCode", args, "denied", "error", 0, "Insufficient role for proposing promo code");
    throw new Error("Permission denied: creating promo code proposals requires manager, admin, or owner role.");
  }

  const rawCode = String(args.code || "").trim().toUpperCase();
  if (rawCode.length < 3 || rawCode.length > 20 || !/^[A-Z0-9_-]+$/.test(rawCode)) {
    throw new Error("Promo code must be 3-20 uppercase alphanumeric characters.");
  }

  const val = Number(args.discountValue);
  if (!Number.isFinite(val) || val <= 0) {
    throw new Error("Discount value must be a positive number.");
  }
  if (args.discountType === "percentage" && (val < 1 || val > 90)) {
    throw new Error("Percentage discount must be between 1% and 90%.");
  }

  const discountSummary =
    args.discountType === "percentage" ? `${Math.round(val)}% off` : `$${val.toFixed(2)} off`;
  const minSpendSummary = args.minSpend ? ` (min spend $${Number(args.minSpend).toFixed(2)})` : "";
  const title = `Create Promo Code ${rawCode}`;
  const description = `Apply ${discountSummary} store-wide${minSpendSummary}. Max uses: ${args.maxUses || "unlimited"}.`;

  const parameters = {
    code: rawCode,
    discountType: args.discountType,
    discountValue: val,
    minSpend: args.minSpend ? Number(args.minSpend) : 0,
    maxUses: args.maxUses ? Number(args.maxUses) : null,
    expiresAt: args.expiresAt || null,
  };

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

  if (!ENTITY_ROLES_MANAGE.includes(ctx.role)) {
    logToolInvocation(ctx, null, "proposePriceChange", args, "denied", "error", 0, "Insufficient role for proposing price change");
    throw new Error("Permission denied: proposing price changes requires manager, admin, or owner role.");
  }

  const price = Number(args.newPrice);
  if (!Number.isFinite(price) || price < 0 || price > 999999.99) {
    throw new Error("Proposed price must be between 0 and 999,999.99.");
  }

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
    const { data: item, error } = await admin
      .from("products")
      .select("id, name")
      .eq("id", args.itemId)
      .maybeSingle();

    if (error || !item) {
      throw new Error("Product not found.");
    }
    itemName = item.name;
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
        });

  // Strict capability validation gates (enforced for authenticated tenant context)
  if (ctx && ctx.tenantId) {
    if (toolName === "proposePromoCode" && !caps.hasProducts) {
      logToolInvocation(ctx, null, "proposePromoCode", args, "denied", "error", 0, "Business has no products capability");
      throw new Error("This business does not have a store or products. Promo codes are not applicable.");
    }
    if ((toolName === "searchMenu" || toolName === "setMenuItemSoldOut") && !caps.hasMenu) {
      logToolInvocation(ctx, null, toolName, args, "denied", "error", 0, "Business has no menu capability");
      throw new Error("This business does not have a food or beverage menu. Menu operations are not applicable.");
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
    case "listRecentOrders":
      return listRecentOrders(ctx, args as { limit?: number });
    case "searchMenu":
      return searchMenu(ctx, args as { query?: string });
    case "listServicesAndBookings":
      return listServicesAndBookings(ctx, args as { limit?: number });
    case "setMenuItemSoldOut":
      return setMenuItemSoldOut(ctx, args as { menuItemId: string; isSoldOut: boolean });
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
