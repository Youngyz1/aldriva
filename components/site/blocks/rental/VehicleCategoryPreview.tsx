"use client";

import { PhotoGallery, type PhotoGalleryClassNames } from "@/components/shared/PhotoGallery";
import { mapVehicleCategoryPreview } from "@/lib/business-profile-rental-booking.mjs";
import { IconMapPin } from "@tabler/icons-react";
import type { RentalPhotoDetails } from "@/lib/rental-photo-details.mjs";
import type { PublicRentalCategory } from "@/lib/actions/rental-public";

export interface VehicleCategoryPreviewLabels {
  heading: string;
  location: string;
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
  previousPhoto: string;
  nextPhoto: string;
}

type RentalVehiclePreview = Pick<PublicRentalCategory, "id" | "name" | "description" | "dailyRate" | "depositAmount" | "currency" | "specs"> & {
  photoUrls: string[];
  photoDetails?: Record<string, RentalPhotoDetails>;
  location?: string | null;
};

const SPEC_LABELS = ["seats", "transmission", "doors", "luggage", "ac"] as const;

export function VehicleCategoryPreview({
  category,
  labels,
  currencyLocale,
  websiteTheme = false,
}: {
  category: RentalVehiclePreview | null;
  labels: VehicleCategoryPreviewLabels;
  currencyLocale: string;
  websiteTheme?: boolean;
}) {
  if (!category) return null;

  const preview = mapVehicleCategoryPreview(category);
  if (!preview) return null;

  const photos = preview.photos.map((url) => ({
    url,
    alt: category.photoDetails?.[url]?.alt,
    label: category.photoDetails?.[url]?.label,
  }));
  const theme = websiteTheme
    ? {
        card: "rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 text-[var(--ps-text)] sm:p-4",
        heading: "text-[var(--ps-text)]",
        muted: "text-[var(--ps-muted)]",
        body: "text-[var(--ps-text)]",
        divider: "border-[var(--ps-border)]",
      }
    : {
        card: "rounded-2xl border border-zinc-200 bg-white p-3 sm:p-4 dark:border-zinc-800 dark:bg-zinc-900",
        heading: "text-zinc-950 dark:text-zinc-100",
        muted: "text-zinc-600 dark:text-zinc-300",
        body: "text-zinc-800 dark:text-zinc-200",
        divider: "border-zinc-200 dark:border-zinc-800",
      };
  const galleryClassNames: PhotoGalleryClassNames = websiteTheme
    ? {
        root: "mb-4 focus-visible:ring-[var(--ps-accent)] focus-visible:ring-offset-[var(--ps-surface)]",
        frame: "bg-[var(--ps-neutral)]",
        counter: "text-[var(--ps-muted)]",
        previousButton: "border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-neutral)] focus-visible:ring-[var(--ps-accent)] focus-visible:ring-offset-[var(--ps-surface)]",
        nextButton: "border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-neutral)] focus-visible:ring-[var(--ps-accent)] focus-visible:ring-offset-[var(--ps-surface)]",
        thumbnailButton: "bg-[var(--ps-neutral)] focus-visible:ring-[var(--ps-accent)] focus-visible:ring-offset-[var(--ps-surface)]",
        activeThumbnailButton: "border-[var(--ps-accent)]",
        inactiveThumbnailButton: "border-[var(--ps-border)]",
      }
    : {
        root: "mb-4 focus-visible:ring-brand-700",
        frame: "bg-zinc-100 dark:bg-zinc-800",
        counter: "text-zinc-600 dark:text-zinc-300",
        previousButton: "border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-100 focus-visible:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800",
        nextButton: "border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-100 focus-visible:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800",
        thumbnailButton: "bg-zinc-100 dark:bg-zinc-800 focus-visible:ring-brand-700",
        activeThumbnailButton: "border-brand-700",
        inactiveThumbnailButton: "border-zinc-300 dark:border-zinc-700",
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
      <PhotoGallery
        photos={photos}
        accessibleName={preview.name}
        labels={labels}
        aspectRatio="16 / 10"
        classNames={galleryClassNames}
      />

      <h2 id="vehicle-category-preview-heading" className={`break-words text-lg font-bold ${theme.heading}`}>
        {preview.name}
      </h2>
      {category.location && (
        <p className={`mt-2 flex min-w-0 items-start gap-1.5 text-sm ${theme.muted}`}>
          <IconMapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0"><span className="font-medium">{labels.location}: </span>{category.location}</span>
        </p>
      )}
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
