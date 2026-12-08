"use client";

import { useMemo, useState } from "react";
import { IconSearch as SearchIcon, IconFilter as FilterIcon } from "@tabler/icons-react";
import type { StorefrontRentalConfig, RentalFleetLabels } from "./types";
import type { PublicRentalVehicle } from "@/lib/actions/rental-public";
import { FleetCard } from "./FleetCardsBlock";

const NO_VEHICLES: PublicRentalVehicle[] = [];

interface FleetGridBlockProps {
  rentalConfig?: StorefrontRentalConfig;
  siteSlug?: string;
  heading?: string;
  subheading?: string;
  labels: RentalFleetLabels;
  currencyLocale?: string;
}

export function FleetGridBlock({ rentalConfig, siteSlug, heading = "Explore Our Fleet", subheading = "Filter by passenger capacity and transmission to find your perfect vehicle.", labels, currencyLocale = "en-US" }: FleetGridBlockProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTransmission, setSelectedTransmission] = useState("all");
  const [selectedSeats, setSelectedSeats] = useState("all");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedMake, setSelectedMake] = useState("all");
  const vehicles = rentalConfig?.vehicles ?? NO_VEHICLES;
  const categories = [...new Map(vehicles.map((vehicle) => [vehicle.categoryId, vehicle.categoryName])).entries()];
  const makes = [...new Set(vehicles.map((vehicle) => vehicle.make))];
  const currency = rentalConfig?.currency || "USD";

  const filteredVehicles = useMemo(() => vehicles.filter((vehicle) => {
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      if (![vehicle.make, vehicle.model, vehicle.categoryName].some((value) => value.toLowerCase().includes(query))) return false;
    }
    if (selectedCategory !== "all" && vehicle.categoryId !== selectedCategory) return false;
    if (selectedMake !== "all" && vehicle.make !== selectedMake) return false;
    const transmission = String(vehicle.specs?.transmission || "automatic").toLowerCase();
    if (selectedTransmission !== "all" && transmission !== selectedTransmission) return false;
    const seats = Number(vehicle.specs?.seats) || 5;
    if (selectedSeats !== "all" && seats < Number(selectedSeats)) return false;
    return true;
  }), [vehicles, searchQuery, selectedCategory, selectedMake, selectedTransmission, selectedSeats]);

  if (!rentalConfig?.enabled) return null;

  return (
    <section id="fleet-catalog" className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="mb-8">
        <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl">{heading}</h2>
        {subheading && <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{subheading}</p>}
      </div>
      <div className="mb-8 flex flex-col items-stretch justify-between gap-4 rounded-2xl border border-zinc-200/80 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900 md:flex-row md:items-center">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">{labels.search}</span>
          <SearchIcon aria-hidden="true" className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input type="search" placeholder={labels.search} value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white py-2 pl-10 pr-4 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100" />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-500"><FilterIcon aria-hidden="true" className="h-4 w-4" />{labels.filter}:</span>
          {categories.length > 1 && <select aria-label={labels.categoryFilter} value={selectedCategory} onChange={(event) => setSelectedCategory(event.target.value)} className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 text-sm text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"><option value="all">{labels.allCategories}</option>{categories.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}
          {makes.length > 1 && <select aria-label={labels.makeFilter} value={selectedMake} onChange={(event) => setSelectedMake(event.target.value)} className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 text-sm text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"><option value="all">{labels.allMakes}</option>{makes.map((make) => <option key={make} value={make}>{make}</option>)}</select>}
          <select aria-label={labels.transmission} value={selectedTransmission} onChange={(event) => setSelectedTransmission(event.target.value)} className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 text-sm text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"><option value="all">{labels.allTransmissions}</option><option value="automatic">{labels.automaticOnly}</option><option value="manual">{labels.manualOnly}</option></select>
          <select aria-label={labels.passengerCapacity} value={selectedSeats} onChange={(event) => setSelectedSeats(event.target.value)} className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 text-sm text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"><option value="all">{labels.allSeats}</option><option value="4">{labels.fourPassengers}</option><option value="5">{labels.fivePassengers}</option><option value="7">{labels.sevenPassengers}</option></select>
        </div>
      </div>
      {filteredVehicles.length === 0 ? (
        <div className="border-t border-dashed border-zinc-300 py-12 text-center dark:border-zinc-800">
          <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{labels.empty}</p>
          <button type="button" onClick={() => { setSearchQuery(""); setSelectedTransmission("all"); setSelectedSeats("all"); setSelectedCategory("all"); setSelectedMake("all"); }} className="mt-4 inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold text-brand-700 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700">{labels.resetFilters}</button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-8 lg:grid-cols-3">
          {filteredVehicles.map((vehicle) => <FleetCard key={vehicle.id} vehicle={vehicle} currency={currency} siteSlug={siteSlug} labels={labels} currencyLocale={currencyLocale} />)}
        </div>
      )}
    </section>
  );
}
