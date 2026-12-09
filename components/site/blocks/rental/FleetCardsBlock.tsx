"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { IconMapPin } from "@tabler/icons-react";
import type { PublicRentalVehicle } from "@/lib/actions/rental-public";
import { formatRentalVehicleTitle } from "@/lib/rental-public-vehicles.mjs";
import type { RentalFleetLabels, StorefrontRentalConfig } from "./types";

const NO_VEHICLES: PublicRentalVehicle[] = [];

interface FleetCardsBlockProps {
  rentalConfig?: StorefrontRentalConfig;
  siteSlug?: string;
  heading?: string;
  subheading?: string;
  labels: RentalFleetLabels;
  currencyLocale?: string;
}

export function FleetCardsBlock({ rentalConfig, siteSlug, heading = "Featured Vehicle Fleet", subheading = "Choose from our fleet of clean, reliable, and fuel-efficient vehicles.", labels, currencyLocale = "en-US" }: FleetCardsBlockProps) {
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [makeFilter, setMakeFilter] = useState("all");
  const vehicles = rentalConfig?.vehicles ?? NO_VEHICLES;
  const categories = [...new Map(vehicles.map((vehicle) => [vehicle.categoryId, vehicle.categoryName])).entries()];
  const makes = [...new Set(vehicles.map((vehicle) => vehicle.make))];
  const visibleVehicles = useMemo(() => vehicles.filter((vehicle) =>
    (categoryFilter === "all" || vehicle.categoryId === categoryFilter) &&
    (makeFilter === "all" || vehicle.make === makeFilter),
  ), [vehicles, categoryFilter, makeFilter]);

  if (!rentalConfig?.enabled || !vehicles.length) return null;

  return (
    <section className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto mb-8 max-w-3xl text-center">
        <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl">{heading}</h2>
        {subheading && <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400 sm:text-base">{subheading}</p>}
      </div>
      {(categories.length > 1 || makes.length > 1) && (
        <div className="mb-6 flex flex-col gap-3 sm:flex-row">
          {categories.length > 1 && (
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
              {labels.categoryFilter}
              <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-900">
                <option value="all">{labels.allCategories}</option>
                {categories.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          )}
          {makes.length > 1 && (
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
              {labels.makeFilter}
              <select value={makeFilter} onChange={(event) => setMakeFilter(event.target.value)} className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-900">
                <option value="all">{labels.allMakes}</option>
                {makes.map((make) => <option key={make} value={make}>{make}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-8 lg:grid-cols-3">
        {visibleVehicles.map((vehicle) => <FleetCard key={vehicle.id} vehicle={vehicle} currency={rentalConfig.currency} siteSlug={siteSlug} labels={labels} currencyLocale={currencyLocale} />)}
      </div>
    </section>
  );
}

export function FleetCard({ vehicle, currency, siteSlug, labels, currencyLocale = "en-US" }: {
  vehicle: PublicRentalVehicle;
  currency: string;
  siteSlug?: string;
  labels: RentalFleetLabels;
  currencyLocale?: string;
}) {
  const bookHref = siteSlug ? `/site/${siteSlug}/book?vehicle=${encodeURIComponent(vehicle.id)}` : `?vehicle=${encodeURIComponent(vehicle.id)}#rental-booking-form`;
  const carName = formatRentalVehicleTitle(vehicle);
  let price: string;
  try {
    price = new Intl.NumberFormat(currencyLocale, { style: "currency", currency: vehicle.currency || currency }).format(vehicle.dailyRate);
  } catch {
    price = `${vehicle.currency || currency} ${vehicle.dailyRate.toFixed(2)}`;
  }

  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-zinc-100 dark:bg-zinc-800">
        {vehicle.photoUrl ? (
          <Image src={vehicle.photoUrl} alt={vehicle.photoDetails?.[vehicle.photoUrl]?.alt?.trim() || carName} fill unoptimized sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 33vw" className="object-cover object-center" />
        ) : <div className="flex h-full items-center justify-center text-xs font-semibold uppercase tracking-wider text-zinc-500">{labels.noPhoto}</div>}
      </div>
      <div className="flex flex-1 flex-col p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">{vehicle.categoryName}</p>
        <h3 className="mt-1 break-words text-lg font-bold text-zinc-900 dark:text-zinc-100">{carName}</h3>
        {vehicle.location && <p className="mt-2 flex min-w-0 items-start gap-1.5 text-sm text-zinc-600 dark:text-zinc-300"><IconMapPin aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /><span className="min-w-0"><span className="font-medium">{labels.location}: </span>{vehicle.location}</span></p>}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
          <p className="text-sm text-zinc-600 dark:text-zinc-300"><span className="font-semibold text-zinc-900 dark:text-zinc-100">{labels.from} {price}</span> / {labels.day}</p>
          <Link href={bookHref} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 motion-reduce:transition-none">
            {labels.book}<span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
    </article>
  );
}
