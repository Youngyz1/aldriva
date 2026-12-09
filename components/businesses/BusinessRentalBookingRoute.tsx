import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getLocale, getTranslations } from "next-intl/server";
import type { RentalSettings } from "@/lib/actions/rental-settings";
import { listPublicRentalBranches, listPublicRentalCategories, listPublicRentalVehicles, type PublicRentalCategory, type PublicRentalVehicle } from "@/lib/actions/rental-public";
import { resolveRentalVehicleLocation } from "@/lib/rental-public-vehicles.mjs";
import { BookingFormBlock, type RentalBookingFormLabels } from "@/components/site/blocks/rental/BookingFormBlock";
import type { VehicleCategoryPreviewLabels } from "@/components/site/blocks/rental/VehicleCategoryPreview";
import type { StorefrontRentalConfig } from "@/components/site/blocks/rental/types";
import { getCapabilitiesForBusiness } from "@/lib/business-taxonomy";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { buildBusinessProfileActions } from "@/lib/business-profile-rules.mjs";
import { buildBusinessProfileHref } from "@/lib/business-profile-offerings-rules.mjs";
import { getBusinessProfileRentalVehicleById } from "@/lib/business-profile-offerings";
import {
  filterBusinessRentalCategories,
  resolveBusinessRentalBookingAvailability,
} from "@/lib/business-profile-rental-booking.mjs";

type RouteProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function LoadingState({ profileHref, backLabel, loadingLabel }: {
  profileHref: string;
  backLabel: string;
  loadingLabel: string;
}) {
  return (
    <main className="mx-auto max-w-[1080px] pb-12">
      <div className="px-4 pt-5 sm:px-6 md:pt-8">
        <Link href={profileHref} className="inline-flex min-h-11 items-center text-sm font-semibold text-zinc-700 hover:text-orange-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">
          <span aria-hidden="true" className="mr-2">←</span>{backLabel}
        </Link>
        <div role="status" aria-live="polite" className="mt-7 min-h-24" aria-label={loadingLabel}>
          <div className="h-8 w-64 max-w-full animate-pulse rounded bg-zinc-200 motion-reduce:animate-none" />
          <p className="mt-3 text-sm text-zinc-600">{loadingLabel}</p>
        </div>
      </div>
      <div aria-hidden="true" className="mx-auto mt-7 max-w-3xl space-y-6 px-4 sm:px-6 lg:px-8">
        <div className="min-h-64 animate-pulse rounded-2xl border border-zinc-200 bg-zinc-100 motion-reduce:animate-none" />
        <div className="min-h-56 animate-pulse rounded-2xl border border-zinc-200 bg-zinc-100 motion-reduce:animate-none" />
      </div>
    </main>
  );
}

function BookingUnavailable({
  profileHref,
  businessName,
  reason,
  phone,
  callHref,
  whatsappHref,
  labels,
}: {
  profileHref: string;
  businessName: string;
  reason: "disabled" | "settings" | "categories";
  phone: string | null;
  callHref: string | null;
  whatsappHref: string | null;
  labels: (key: string, values?: Record<string, string | number>) => string;
}) {
  const messageKey = reason === "settings"
    ? "unavailableSettings"
    : reason === "categories"
      ? "unavailableCategories"
      : "unavailableDisabled";

  return (
    <section aria-labelledby="rental-unavailable-title" className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 id="rental-unavailable-title" className="text-xl font-bold tracking-tight text-zinc-950">
        {labels("unavailableTitle")}
      </h1>
      <p className="mt-2 max-w-2xl text-base leading-7 text-zinc-700">
        {labels(messageKey, { businessName })}
      </p>
      {phone && <p className="mt-2 text-sm text-zinc-600">{labels("contactPrompt")}</p>}
      {(callHref || whatsappHref) && (
        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          {callHref && (
            <a href={callHref} className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-700 px-5 text-sm font-semibold text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 motion-reduce:transition-none">
              {labels("call")}
            </a>
          )}
          {whatsappHref && (
            <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center justify-center rounded-xl border border-zinc-300 px-5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 motion-reduce:transition-none">
              {labels("whatsapp")}
            </a>
          )}
        </div>
      )}
      <Link href={profileHref} className="mt-6 inline-flex min-h-11 items-center text-sm font-semibold text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">
        {labels("backToProfile")}
      </Link>
    </section>
  );
}

function getPublicRentalSettings(row: Record<string, unknown>): RentalSettings {
  const confirmationMode = row.rental_confirmation_mode === "instant" ? "instant" : "approval";
  const billingBoundary = row.rental_billing_boundary === "calendar_day" ? "calendar_day" : "rolling_24h";
  const minNoticeHours = row.rental_min_notice_hours == null ? 2 : Number(row.rental_min_notice_hours);
  const minDriverAge = row.rental_min_driver_age == null ? 21 : Number(row.rental_min_driver_age);

  return {
    confirmationMode,
    allocationMode: "manual",
    minNoticeHours: Number.isFinite(minNoticeHours) ? minNoticeHours : 2,
    billingBoundary,
    requireLicenseDob: typeof row.rental_require_license_dob === "boolean" ? row.rental_require_license_dob : true,
    minDriverAge: Number.isFinite(minDriverAge) ? minDriverAge : 21,
    depositPolicy: typeof row.rental_deposit_policy === "string" ? row.rental_deposit_policy : null,
    cancellationPolicy: typeof row.rental_cancellation_policy === "string" ? row.rental_cancellation_policy : null,
    rentalTerms: typeof row.rental_terms === "string" ? row.rental_terms : null,
    paymentPolicy: "offline",
    advancePct: null,
    paymentLinkHours: 48,
    lateFeeGraceMinutes: 60,
    lateFeePerDay: 0,
    allowPayAtPickup: row.rental_allow_pay_at_pickup === true,
  };
}

function makeFormLabels(
  t: (key: string, values?: Record<string, string | number>) => string,
  businessName: string,
  minDriverAge: number,
  minNoticeHours: number,
): RentalBookingFormLabels {
  const keys: Array<keyof RentalBookingFormLabels> = [
    "dateRangeError", "quoteUnavailable", "systemConfigurationError", "submitFailure", "confirmedTitle",
    "requestTitle", "confirmedDescription", "requestDescription", "bookingReference", "viewBooking",
    "leaveEmpty", "stepVehicle", "selectVehicle", "pickupLocation", "returnLocation", "mainDepot",
    "pickupDate", "pickupTime", "returnDate", "returnTime", "stepDriver", "fullName", "namePlaceholder",
    "email", "emailPlaceholder", "phone", "phonePlaceholder", "licenseNumber", "licensePlaceholder",
    "issuingCountry", "countryPlaceholder", "dateOfBirth", "stepSummary", "duration", "day", "days",
    "rollingDays", "calendarDays", "dailyRate", "rentalTotal", "deposit", "depositDescription",
    "calculatingQuote", "terms", "processing", "secureCheckout", "submitRequest", "perDay",
    "chooseCar", "chooseVehicle", "location", "categoryFilter", "allCategories", "makeFilter", "allMakes",
    "noVehicles", "bookedDates", "moreVehicles", "fromDailyRate",
  ];
  const result: Record<string, string> = {
    heading: t("heading", { businessName }),
    subheading: t("subheading"),
    backToBusiness: t("backToBusiness", { businessName }),
  };
  for (const key of keys) {
    result[key] = key === "dateOfBirth"
      ? t(key, { age: minDriverAge })
      : key === "terms"
        ? t(key, { minAge: minDriverAge })
        : key === "fromDailyRate"
          ? t(key, { price: "{price}" })
        : t(key);
  }

  const errorCodes = [
    "invalid_submission", "rate_limited", "terms_required", "invalid_customer_name", "invalid_customer_email",
    "business_not_found", "invalid_dates", "insufficient_notice", "license_required", "dob_required",
    "dob_invalid", "dob_in_future", "under_age", "category_not_found", "vehicle_unavailable", "fully_booked", "vehicle_conflict",
    "duration_too_short", "duration_too_long", "unexpected_error",
  ];
  const actionErrors = Object.fromEntries(errorCodes.map((code) => [
    code,
    t(`actionErrors.${code}`, code === "under_age"
      ? { minAge: minDriverAge }
      : code === "insufficient_notice" ? { hours: minNoticeHours } : undefined),
  ]));

  return {
    ...result,
    actionErrors,
    quoteErrors: {
      invalidDates: t("quoteErrors.invalidDates"),
      rateLimited: t("quoteErrors.rateLimited"),
      categoryNotFound: t("quoteErrors.categoryNotFound"),
      vehicleUnavailable: t("quoteErrors.vehicleUnavailable"),
    },
  } as unknown as RentalBookingFormLabels;
}

function makePreviewLabels(t: (key: string, values?: Record<string, string | number>) => string): VehicleCategoryPreviewLabels {
  return {
    heading: t("heading"),
    location: t("location"),
    dailyRate: t("dailyRate"),
    deposit: t("deposit"),
    specs: t("specs"),
    seats: t("seats"),
    transmission: t("transmission"),
    automatic: t("automatic"),
    manual: t("manual"),
    doors: t("doors"),
    luggage: t("luggage"),
    airConditioning: t("airConditioning"),
    yes: t("yes"),
    no: t("no"),
    galleryLabel: t("galleryLabel"),
    photoLabel: t("photoLabel", { current: "{current}", total: "{total}" }),
    previousPhoto: t("previousPhoto"),
    nextPhoto: t("nextPhoto"),
  };
}

async function BusinessRentalBookingContent({
  slug,
  categoryId,
  vehicleId,
  profileHref,
  currencyLocale,
}: {
  slug: string;
  categoryId: string | null;
  vehicleId: string | null;
  profileHref: string;
  currencyLocale: string;
}) {
  await connection();
  const admin = createSupabaseAdmin();
  const { data: business, error: businessError } = await admin
    .from("businesses")
    .select("id, organizer_id, slug, name, status, is_flagged, industry, category, business_type, phone, address, city, state, country")
    .eq("slug", slug)
    .eq("status", "active")
    .or("is_flagged.is.null,is_flagged.eq.false")
    .maybeSingle();

  if (businessError) {
    const t = await getTranslations("RentalBooking");
    return (
      <main className="mx-auto max-w-[1080px] pb-12">
        <div className="px-4 pt-5 sm:px-6 md:pt-8">
          <Link href={profileHref} className="inline-flex min-h-11 items-center text-sm font-semibold text-zinc-700 hover:text-orange-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">
            <span aria-hidden="true" className="mr-2">←</span>{t("backToProfile")}
          </Link>
          <p role="alert" className="mt-7 max-w-2xl text-base leading-7 text-zinc-700">{t("loadingError")}</p>
        </div>
      </main>
    );
  }
  if (!business || business.status !== "active" || business.is_flagged === true) notFound();

  const businessName = typeof business.name === "string" && business.name.trim() ? business.name.trim() : slug;
  const organizerId = typeof business.organizer_id === "string" ? business.organizer_id : null;
  const isRentalBusiness = getCapabilitiesForBusiness(business.industry ?? "", business.category ?? "", business.business_type ?? "")
    .some((capability) => capability === "VEHICLES" || capability === "VEHICLE_RENTAL");

  const emptyResult = { data: null, error: null };
  const [settingsResult, publicCategories, publicVehicles, publicBranches] = await Promise.all([
    organizerId
      ? admin.from("businesses")
        .select("rental_confirmation_mode, rental_min_notice_hours, rental_billing_boundary, rental_require_license_dob, rental_min_driver_age, rental_deposit_policy, rental_cancellation_policy, rental_terms, rental_allow_pay_at_pickup")
        .eq("id", business.id)
        .eq("organizer_id", organizerId)
        .maybeSingle()
      : Promise.resolve(emptyResult),
    organizerId && isRentalBusiness ? listPublicRentalCategories(organizerId, business.id) : Promise.resolve([] as PublicRentalCategory[]),
    organizerId && isRentalBusiness ? listPublicRentalVehicles(organizerId, business.id) : Promise.resolve([] as PublicRentalVehicle[]),
    isRentalBusiness ? listPublicRentalBranches(business.id) : Promise.resolve([]),
  ]);
  const categories = filterBusinessRentalCategories(publicCategories, business.id);
  const businessLocation = resolveRentalVehicleLocation(null, null, business);
  const exactRequestedVehicle = vehicleId && organizerId && isRentalBusiness && !publicVehicles.some((vehicle) => vehicle.id === vehicleId)
    ? await getBusinessProfileRentalVehicleById(organizerId, business.id, vehicleId, {
      city: business.city,
      state: business.state,
      country: business.country,
    })
    : null;
  const bookingVehicles = exactRequestedVehicle
    ? [...publicVehicles, exactRequestedVehicle]
    : publicVehicles;
  const vehiclesWithLocation = bookingVehicles.map((vehicle) => ({
    ...vehicle,
    location: vehicle.location || businessLocation,
  }));
  const settingsAvailable = !settingsResult.error && Boolean(settingsResult.data);
  const availability = resolveBusinessRentalBookingAvailability({
    businessIsPublic: business.status === "active" && business.is_flagged !== true,
    hasOrganizer: Boolean(organizerId),
    isRentalBusiness,
    settingsAvailable,
    categories,
  });
  if (availability.state === "not_found") notFound();

  const t = await getTranslations("RentalBooking");
  const formT = await getTranslations("RentalBooking.form");
  const previewT = await getTranslations("RentalBooking.vehiclePreview");
  const translate = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const translateForm = formT as unknown as (key: string, values?: Record<string, string | number>) => string;
  const translatePreview = previewT as unknown as (key: string, values?: Record<string, string | number>) => string;
  const phone = typeof business.phone === "string" ? business.phone : null;
  const actions = buildBusinessProfileActions({ phone });
  const callHref = actions.find((action: { kind: string }) => action.kind === "call")?.href ?? null;
  const rawWhatsAppHref = actions.find((action: { kind: string }) => action.kind === "whatsapp")?.href ?? null;
  let whatsappHref: string | null = null;
  if (typeof rawWhatsAppHref === "string") {
    try {
      const url = new URL(rawWhatsAppHref);
      if (url.protocol === "https:" && url.hostname === "wa.me") {
        url.searchParams.set("text", t("whatsappMessage", { businessName }));
        whatsappHref = url.toString();
      }
    } catch {
      whatsappHref = null;
    }
  }

  if (availability.state === "unavailable") {
    return (
      <main className="mx-auto max-w-[1080px] pb-12">
        <BookingUnavailable
          profileHref={profileHref}
          businessName={businessName}
          reason={availability.reason}
          phone={phone}
          callHref={callHref}
          whatsappHref={whatsappHref}
          labels={translate}
        />
      </main>
    );
  }

  const settings = getPublicRentalSettings(settingsResult.data as Record<string, unknown>);
  return (
    <main className="mx-auto max-w-[1080px] pb-12">
        <BookingFormBlock
          rentalConfig={{
            enabled: true,
            organizerId: organizerId!,
            businessId: business.id,
            businessName,
            currency: categories[0]?.currency || "USD",
            settings,
            categories,
            vehicles: vehiclesWithLocation,
            branches: publicBranches,
          } satisfies StorefrontRentalConfig}
          initialCategoryId={categoryId ?? undefined}
          initialVehicleId={vehicleId ?? undefined}
          businessHomeHref={profileHref}
          businessHomeLabel={t("backToProfile")}
          labels={makeFormLabels(translateForm, businessName, settings.minDriverAge, settings.minNoticeHours)}
          previewLabels={makePreviewLabels(translatePreview)}
          currencyLocale={currencyLocale}
          policies={{
            rentalTerms: settingsResult.data?.rental_terms ?? null,
            depositPolicy: settingsResult.data?.rental_deposit_policy ?? null,
            cancellationPolicy: settingsResult.data?.rental_cancellation_policy ?? null,
          }}
          policyLabels={{
            rentalTerms: t("rentalTerms"),
            depositPolicy: t("depositPolicy"),
            cancellationPolicy: t("cancellationPolicy"),
          }}
        />
    </main>
  );
}

export async function BusinessRentalBookingRoute({ params, searchParams }: RouteProps) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const locale = await getLocale();
  const t = await getTranslations("RentalBooking");
  const profileHref = buildBusinessProfileHref(locale, slug);
  const categoryId = typeof query.category === "string" ? query.category : null;
  const vehicleId = typeof query.vehicle === "string" ? query.vehicle : null;

  return (
    <Suspense fallback={<LoadingState profileHref={profileHref} backLabel={t("backToProfile")} loadingLabel={t("loading")} />}>
      <BusinessRentalBookingContent
        slug={slug}
        categoryId={categoryId}
        vehicleId={vehicleId}
        profileHref={profileHref}
        currencyLocale={locale === "fr" ? "fr-FR" : "en-US"}
      />
    </Suspense>
  );
}
