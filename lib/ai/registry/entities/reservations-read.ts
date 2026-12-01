/**
 * lib/ai/registry/entities/reservations-read.ts
 *
 * Commit 16a: generic-read entity for reservations
 * (db/migration_176_reservations.sql) — covers restaurant table bookings
 * AND service/clinic appointments, differentiated only by the
 * booking_type filter value, not a different table. No money column —
 * ENTITY_ROLES_ALL (every chat member) may read it.
 */

import type { EntityDefinition } from "../types";

export const RESERVATIONS_READ_ENTITY: EntityDefinition = {
  toolName: "reservations_read",
  table: "reservations",
  scope: { kind: "direct", column: "organizer_id" },
  safeColumns: ["id", "reservation_number", "booking_type", "status", "party_size", "starts_at"],
  capability: "hasBookingsOrReservations",
  dateField: "starts_at",
  allowedFilterColumns: ["booking_type", "status"],
  allowedFilterValues: {
    booking_type: ["table", "rental", "appointment"],
    status: ["pending", "confirmed", "declined", "seated", "completed", "no_show", "cancelled"],
  },
  rowCap: 50,
};
