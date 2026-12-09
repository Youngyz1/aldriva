/**
 * components/site/blocks/rental/types.ts
 *
 * Types for Vehicle Rental website V2 storefront blocks.
 */

import type { PublicRentalCategory, PublicRentalBranch, PublicRentalVehicle } from "@/lib/actions/rental-public";
import type { RentalSettings } from "@/lib/actions/rental-settings";

export interface StorefrontRentalConfig {
  enabled: boolean;
  organizerId: string;
  businessId: string;
  businessName: string;
  siteSlug?: string;
  currency: string;
  settings: RentalSettings;
  categories: PublicRentalCategory[];
  vehicles: PublicRentalVehicle[];
  branches: PublicRentalBranch[];
}

export interface RentalFleetLabels {
  book: string;
  location: string;
  noPhoto: string;
  from: string;
  day: string;
  categoryFilter: string;
  allCategories: string;
  makeFilter: string;
  allMakes: string;
  search: string;
  empty: string;
  resetFilters: string;
  filter: string;
  allTransmissions: string;
  automaticOnly: string;
  manualOnly: string;
  transmission: string;
  allSeats: string;
  fourPassengers: string;
  fivePassengers: string;
  sevenPassengers: string;
  passengerCapacity: string;
}
