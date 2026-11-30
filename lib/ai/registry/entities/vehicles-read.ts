/**
 * lib/ai/registry/entities/vehicles-read.ts
 *
 * Commit 16a: generic-read entity for the car-rental fleet (db/migration_224_rental_fleet_schema.sql).
 * No money column on this table — ENTITY_ROLES_ALL (every chat member) may read it,
 * same as menu_items_read.
 */

import type { EntityDefinition } from "../types";

export const VEHICLES_READ_ENTITY: EntityDefinition = {
  toolName: "vehicles_read",
  table: "vehicles",
  scope: { kind: "direct", column: "organizer_id" },
  safeColumns: ["id", "make", "model", "year", "status", "fuel_type", "current_mileage", "is_active"],
  capability: "hasRentals",
  allowedFilterColumns: ["status", "fuel_type", "is_active"],
  allowedFilterValues: {
    status: ["available", "rented", "maintenance", "out_of_service"],
    fuel_type: ["gasoline", "diesel", "electric", "hybrid"],
    is_active: ["true", "false"],
  },
  rowCap: 50,
};
