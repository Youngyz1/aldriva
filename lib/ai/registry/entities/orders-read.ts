/**
 * lib/ai/registry/entities/orders-read.ts
 *
 * Commit 16a: generic-read entity for orders (db/migration_171_orders.sql).
 * No capability gate — orders exist for any business with a store/menu/
 * online-ordering, same universal availability as getRevenueSummary/
 * listPaymentsAndRefunds (organizer-assistant-engine.ts's unconditional
 * "Financial & Sales Reporting" section). total_amount is money (reviewed
 * exception in column-policy.ts) — gated behind minimumRole
 * ENTITY_ROLES_MANAGE (owner/admin/manager only).
 */

import type { EntityDefinition } from "../types";
import { ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";

export const ORDERS_READ_ENTITY: EntityDefinition = {
  toolName: "orders_read",
  table: "orders",
  scope: { kind: "direct", column: "organizer_id" },
  safeColumns: ["id", "order_number", "status", "payment_status", "fulfilment_type", "total_amount", "created_at"],
  dateField: "created_at",
  sumField: "total_amount",
  allowedFilterColumns: ["status", "payment_status", "fulfilment_type"],
  allowedFilterValues: {
    status: ["pending", "accepted", "preparing", "ready", "completed", "cancelled"],
    payment_status: ["unpaid", "paid", "refunded"],
    fulfilment_type: ["pickup", "delivery"],
  },
  minimumRole: ENTITY_ROLES_MANAGE,
  rowCap: 50,
};
