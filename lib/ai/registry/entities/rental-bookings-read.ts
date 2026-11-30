/**
 * lib/ai/registry/entities/rental-bookings-read.ts
 *
 * Commit 16a: generic-read entity for car-rental bookings
 * (db/migration_225_rental_bookings_schema.sql). rental_amount is money
 * (reviewed exception in column-policy.ts) — gated behind minimumRole
 * ENTITY_ROLES_MANAGE (owner/admin/manager only), tighter than the
 * ENTITY_ROLES_ALL default for non-money entities.
 */

import type { EntityDefinition } from "../types";
import { ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";

export const RENTAL_BOOKINGS_READ_ENTITY: EntityDefinition = {
  toolName: "rental_bookings_read",
  table: "rental_bookings",
  scope: { kind: "direct", column: "organizer_id" },
  safeColumns: ["id", "booking_number", "status", "starts_at", "ends_at", "rental_amount", "payment_status"],
  capability: "hasRentals",
  dateField: "starts_at",
  sumField: "rental_amount",
  allowedFilterColumns: ["status", "payment_status"],
  allowedFilterValues: {
    status: ["pending", "confirmed", "active", "completed", "cancelled", "expired", "no_show"],
    payment_status: ["unpaid", "paid", "refunded"],
  },
  minimumRole: ENTITY_ROLES_MANAGE,
  rowCap: 50,
};
