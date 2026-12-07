"use client";

import { useState } from "react";
import { safeImageSrc } from "@/lib/image-url";
import { mapVehicleCategoryPreview } from "@/lib/business-profile-rental-booking.mjs";
import type { PublicRentalCategory } from "@/lib/actions/rental-public";

export interface VehicleCategoryPreviewLabels {
  heading: string;
  dailyRate: string;
  deposit: string;
  specs: string;
  seats: string;
  transmission: string;
  automatic: string;
  manual: string;
  doors: string;
  luggage: string;
  airConditioning: string;
  yes: string;
  no: string;
  galleryLabel: string;
  photoLabel: string;
}

const SPEC_LABELS = ["seats", "transmission", "doors", "luggage", "ac"] as const;

export function VehicleCategoryPreview({
  category,
  labels,
  currencyLocale,
  websiteTheme = false,
}: {
  category: PublicRentalCategory | null;
  labels: VehicleCategoryPreviewLabels;
  currencyLocale: string;
  websiteTheme?: boolean;
}) {
  const [selectedPhoto, setSelectedPhoto] = useState(0);
  if (!category) return null;

  const preview = mapVehicleCategoryPreview(category);
  if (!preview) return null;

  const photos = preview.photos.map((source) => safeImageSrc(source)).filter((source): source is string => Boolean(source));
  const activeIndex = Math.min(selectedPhoto, Math.max(photos.length - 1, 0));
  const theme = websiteTheme
    ? {
        card: "rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 text-[var(--ps-text)] sm:p-4",
        image: "bg-[var(--ps-neutral)]",
        heading: "text-[var(--ps-text)]",
        muted: "text-[var(--ps-muted)]",
        body: "text-[var(--ps-text)]",
        divider: "border-[var(--ps-border)]",
        activePhoto: "border-[var(--ps-accent)]",
        inactivePhoto: "border-[var(--ps-border)]",
        focusRing: "focus-visible:ring-[var(--ps-accent)]",
      }
    : {
        card: "rounded-2xl border border-zinc-200 bg-white p-3 sm:p-4 dark:border-zinc-800 dark:bg-zinc-900",
        image: "bg-zinc-100 dark:bg-zinc-800",
        heading: "text-zinc-950 dark:text-zinc-100",
        muted: "text-zinc-600 dark:text-zinc-300",
        body: "text-zinc-800 dark:text-zinc-200",
        divider: "border-zinc-200 dark:border-zinc-800",
        activePhoto: "border-brand-700",
        inactivePhoto: "border-zinc-300 dark:border-zinc-700",
        focusRing: "focus-visible:ring-brand-700",
      };
  const formatMoney = (amount: number) => {
    try {
      return new Intl.NumberFormat(currencyLocale, {
        style: "currency",
        currency: preview.currency || category.currency,
      }).format(amount);
    } catch {
      return `${preview.currency || category.currency} ${amount.toFixed(2)}`;
    }
  };
  const specs = preview.specs.flatMap(({ key, value }) => {
    if (!SPEC_LABELS.includes(key as (typeof SPEC_LABELS)[number])) return [];
    const labelKey = key === "ac" ? "airConditioning" : key;
    const text = key === "ac"
      ? value ? labels.yes : labels.no
      : key === "transmission"
        ? value === "manual" ? labels.manual : value === "automatic" ? labels.automatic : String(value)
        : String(value);
    return [{ label: labels[labelKey as keyof VehicleCategoryPreviewLabels], value: text }];
  });

  return (
    <aside aria-labelledby="vehicle-category-preview-heading" className={`min-w-0 ${theme.card}`}>
      {photos.length > 0 && (
        <div className="mb-4">
          <div className={`aspect-[16/10] overflow-hidden rounded-xl ${theme.image}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={photos[activeIndex]}
              src={photos[activeIndex]}
              alt={preview.name}
              loading="eager"
              className="h-full w-full object-cover"
              onError={(event) => { event.currentTarget.style.visibility = "hidden"; }}
            />
          </div>
          {photos.length > 1 && (
            <div role="group" aria-label={`${preview.name} ${labels.galleryLabel}`} className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {photos.map((source, index) => (
                <button
                  key={`${source}-${index}`}
                  type="button"
                  aria-pressed={activeIndex === index}
                  aria-label={labels.photoLabel.replace("{current}", String(index + 1)).replace("{total}", String(photos.length))}
                  onClick={() => setSelectedPhoto(index)}
                  className={`min-h-11 min-w-11 shrink-0 overflow-hidden rounded-lg border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${theme.focusRing} ${activeIndex === index ? theme.activePhoto : theme.inactivePhoto}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={source} alt="" aria-hidden="true" loading="lazy" className="h-11 w-11 object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <h2 id="vehicle-category-preview-heading" className={`break-words text-lg font-bold ${theme.heading}`}>
        {preview.name}
      </h2>
      {preview.description && <p className={`mt-1 whitespace-pre-line text-sm leading-6 ${theme.muted}`}>{preview.description}</p>}

      {(preview.dailyRate !== null || (preview.depositAmount !== null && preview.depositAmount > 0)) && (
        <dl className={`mt-4 grid grid-cols-1 gap-2 border-t pt-3 text-sm ${theme.divider}`}>
          {preview.dailyRate !== null && (
            <div className="flex items-center justify-between gap-3">
              <dt className={theme.muted}>{labels.dailyRate}</dt>
              <dd className={`shrink-0 font-semibold ${theme.heading}`}>{formatMoney(preview.dailyRate)}</dd>
            </div>
          )}
          {preview.depositAmount !== null && preview.depositAmount > 0 && (
            <div className="flex items-center justify-between gap-3">
              <dt className={theme.muted}>{labels.deposit}</dt>
              <dd className={`shrink-0 font-semibold ${theme.heading}`}>{formatMoney(preview.depositAmount)}</dd>
            </div>
          )}
        </dl>
      )}

      {specs.length > 0 && (
        <div className={`mt-4 border-t pt-3 ${theme.divider}`}>
          <h3 className={`text-sm font-semibold ${theme.heading}`}>{labels.specs}</h3>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
            {specs.map(({ label, value }) => (
              <div key={label} className="min-w-0">
                <dt className={`text-xs ${theme.muted}`}>{label}</dt>
                <dd className={`break-words font-medium ${theme.body}`}>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </aside>
  );
}
