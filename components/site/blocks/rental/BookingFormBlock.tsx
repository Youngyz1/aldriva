"use client";

import { useState, useEffect, useTransition, useId, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  IconCalendar as CalendarIcon,
  IconMapPin as MapPinIcon,
  IconClock as ClockIcon,
  IconCar as CarIcon,
  IconCheck as CheckIcon,
  IconAlertCircle as AlertIcon,
  IconShieldCheck as ShieldIcon,
  IconArrowRight as ArrowRightIcon,
  IconArrowLeft as ArrowLeftIcon,
} from "@tabler/icons-react";
import type { StorefrontRentalConfig } from "./types";
import {
  buildRentalVehiclePhotoUrls,
  filterRentalVehicleChooser,
  formatRentalVehicleTitle,
  getInitialRentalVehicleId,
  orderRentalVehicleAlternatives,
} from "@/lib/rental-public-vehicles.mjs";
import { VehicleCategoryPreview, type VehicleCategoryPreviewLabels } from "./VehicleCategoryPreview";
import {
  getRentalQuote,
  getAvailablePublicRentalVehicles,
  submitPublicRentalBooking,
  type RentalQuote,
  type PublicRentalVehicle,
} from "@/lib/actions/rental-public";
import {
  offersPaymentChoice,
  type PaymentChoice,
} from "@/lib/rental/payment-choice";

interface BookingFormBlockProps {
  rentalConfig?: StorefrontRentalConfig;
  siteSlug?: string;
  initialCategoryId?: string;
  initialVehicleId?: string;
  businessHomeHref?: string;
  businessHomeLabel?: string;
  heading?: string;
  subheading?: string;
  labels?: Partial<RentalBookingFormLabels>;
  previewLabels?: VehicleCategoryPreviewLabels;
  policies?: {
    rentalTerms?: string | null;
    depositPolicy?: string | null;
    cancellationPolicy?: string | null;
  };
  currencyLocale?: string;
  policyLabels?: {
    rentalTerms: string;
    depositPolicy: string;
    cancellationPolicy: string;
  };
}

export interface RentalBookingFormLabels {
  heading: string;
  subheading: string;
  dateRangeError: string;
  quoteUnavailable: string;
  systemConfigurationError: string;
  submitFailure: string;
  backToBusiness: string;
  confirmedTitle: string;
  requestTitle: string;
  confirmedDescription: string;
  requestDescription: string;
  bookingReference: string;
  viewBooking: string;
  leaveEmpty: string;
  stepVehicle: string;
  selectVehicle: string;
  chooseCar: string;
  chooseVehicle: string;
  categoryFilter: string;
  allCategories: string;
  makeFilter: string;
  allMakes: string;
  noVehicles: string;
  bookedDates: string;
  moreVehicles: string;
  location: string;
  pickupLocation: string;
  returnLocation: string;
  mainDepot: string;
  pickupDate: string;
  pickupTime: string;
  returnDate: string;
  returnTime: string;
  stepDriver: string;
  fullName: string;
  namePlaceholder: string;
  email: string;
  emailPlaceholder: string;
  phone: string;
  phonePlaceholder: string;
  licenseNumber: string;
  licensePlaceholder: string;
  issuingCountry: string;
  countryPlaceholder: string;
  dateOfBirth: string;
  stepSummary: string;
  duration: string;
  day: string;
  days: string;
  rollingDays: string;
  calendarDays: string;
  dailyRate: string;
  rentalTotal: string;
  deposit: string;
  depositDescription: string;
  calculatingQuote: string;
  terms: string;
  processing: string;
  secureCheckout: string;
  submitRequest: string;
  perDay: string;
  fromDailyRate: string;
  paymentChoiceLabel: string;
  paymentChoiceOnline: string;
  paymentChoicePickup: string;
  actionErrors: Record<string, string>;
  quoteErrors: Record<string, string>;
}

const ENGLISH_LABELS: RentalBookingFormLabels = {
  heading: "Complete Your Reservation",
  subheading: "Enter driver information and review the rental quote to reserve your vehicle.",
  dateRangeError: "Return date must be strictly after pickup date.",
  quoteUnavailable: "Failed to calculate quote.",
  systemConfigurationError: "System configuration error.",
  submitFailure: "Failed to complete reservation request.",
  backToBusiness: "Back to {businessName}",
  confirmedTitle: "Reservation Confirmed!",
  requestTitle: "Booking Request Received",
  confirmedDescription: "Your vehicle rental is confirmed. A receipt and confirmation email have been sent to you.",
  requestDescription: "Your request is pending owner review. We will notify you once your booking is confirmed.",
  bookingReference: "Booking Reference",
  viewBooking: "View & Track Booking",
  leaveEmpty: "Leave this empty",
  stepVehicle: "1. Vehicle & Schedule",
  selectVehicle: "Select Vehicle Category",
  chooseCar: "Choose this car",
  chooseVehicle: "Choose a vehicle",
  categoryFilter: "Category",
  allCategories: "All categories",
  makeFilter: "Make",
  allMakes: "All makes",
  noVehicles: "No cars are available to book right now.",
  bookedDates: "This car is booked for those dates. Choose another available car.",
  moreVehicles: "More vehicles",
  location: "Location",
  pickupLocation: "Pickup Location",
  returnLocation: "Return Location",
  mainDepot: "Main Depot",
  pickupDate: "Pickup date",
  pickupTime: "Pickup time",
  returnDate: "Return date",
  returnTime: "Return time",
  stepDriver: "2. Driver Information",
  fullName: "Full Legal Name",
  namePlaceholder: "As shown on driver's license",
  email: "Email Address",
  emailPlaceholder: "confirmation@example.com",
  phone: "Phone Number (optional)",
  phonePlaceholder: "+1 (555) 000-0000",
  licenseNumber: "Driver's License Number",
  licensePlaceholder: "License number",
  issuingCountry: "Issuing Country",
  countryPlaceholder: "US, CA, UK, etc.",
  dateOfBirth: "Date of Birth (Min age: {age})",
  stepSummary: "3. Price Summary & Agreement",
  duration: "Duration:",
  day: "day",
  days: "days",
  rollingDays: "24h blocks",
  calendarDays: "calendar days",
  dailyRate: "Daily rate:",
  rentalTotal: "Rental Charge Total:",
  deposit: "Refundable Security Deposit:",
  depositDescription: "is collected separately upon physical vehicle pickup and returned in full after clean inspection. It is not charged today.",
  calculatingQuote: "Calculating rental quote…",
  terms: "I agree to the rental terms and conditions, confirm the primary driver is at least {minAge} years of age, and understand a physical license inspection and refundable security deposit are required at pickup.",
  processing: "Processing Reservation…",
  secureCheckout: "Continue to Secure Checkout",
  submitRequest: "Submit Booking Request",
  perDay: "day",
  fromDailyRate: "From {price} / day",
  paymentChoiceLabel: "How would you like to pay?",
  paymentChoiceOnline: "Pay online now",
  paymentChoicePickup: "Pay at pickup",
  actionErrors: {
    invalid_submission: "Invalid submission detected.",
    rate_limited: "Too many booking requests. Please wait a moment before trying again.",
    terms_required: "You must accept the rental terms and agreement to continue.",
    invalid_customer_name: "Please enter your full legal name.",
    invalid_customer_email: "Please enter a valid email address.",
    business_not_found: "Rental business not found.",
    invalid_dates: "Check the pickup and return dates and try again.",
    insufficient_notice: "Your pickup time does not meet the minimum advance notice.",
    license_required: "A valid driver's license number is required.",
    dob_required: "Date of birth is required to verify driver eligibility.",
    dob_invalid: "Enter a valid date of birth.",
    dob_in_future: "Date of birth must be in the past.",
    under_age: "The primary driver does not meet the minimum age requirement.",
    category_not_found: "Vehicle category not found.",
    vehicle_unavailable: "This car is no longer available to book.",
    fully_booked: "All vehicles in this category are booked for your selected dates.",
    vehicle_conflict: "The requested vehicle is no longer available.",
    duration_too_short: "Minimum rental duration is 1 day.",
    duration_too_long: "Maximum rental duration is 30 days.",
    unexpected_error: "We could not complete the reservation. Please try again.",
  },
  quoteErrors: {
    invalidDates: "Invalid date range.",
    rateLimited: "Too many requests. Please wait a moment and try again.",
    categoryNotFound: "Vehicle category not found.",
    vehicleUnavailable: "This car is booked for those dates. Choose another available car.",
  },
};

function validDatePrefill(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? value
    : null;
}

export function BookingFormBlock({
  rentalConfig,
  siteSlug,
  initialCategoryId,
  initialVehicleId,
  businessHomeHref,
  businessHomeLabel,
  heading,
  subheading,
  labels,
  previewLabels,
  policies,
  currencyLocale,
  policyLabels,
}: BookingFormBlockProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const copy = useMemo<RentalBookingFormLabels>(() => ({
    ...ENGLISH_LABELS,
    ...labels,
    actionErrors: { ...ENGLISH_LABELS.actionErrors, ...labels?.actionErrors },
    quoteErrors: { ...ENGLISH_LABELS.quoteErrors, ...labels?.quoteErrors },
  }), [labels]);
  const formHeading = labels?.heading ?? heading ?? copy.heading;
  const formSubheading = labels?.subheading ?? subheading ?? copy.subheading;
  const isProfileBookingPage = Boolean(businessHomeHref);
  const isWebsiteBookingPage = Boolean(siteSlug) && !isProfileBookingPage;

  // Honeypot ID
  const hpId = useId();

  // Defaults
  const defaultStart = new Date(Date.now() + 86400000);
  defaultStart.setHours(10, 0, 0, 0);
  const defaultEnd = new Date(Date.now() + 86400000 * 4);
  defaultEnd.setHours(10, 0, 0, 0);

  const categories = rentalConfig?.categories || [];
  const vehicles = rentalConfig?.vehicles || [];
  const requestedVehicleId = searchParams.get("vehicle") ?? initialVehicleId ?? undefined;
  const selectedVehicleId = getInitialRentalVehicleId(requestedVehicleId, vehicles);
  const categoryFilterId = initialCategoryId ?? searchParams.get("category") ?? "";
  const chooserVehicles = filterRentalVehicleChooser(vehicles, categoryFilterId);
  const initialStartDate = validDatePrefill(searchParams.get("start") || searchParams.get("startDate")) || defaultStart.toISOString().slice(0, 10);
  const initialStartTime = searchParams.get("startTime") || "10:00";
  const initialEndDate = validDatePrefill(searchParams.get("end") || searchParams.get("endDate")) || defaultEnd.toISOString().slice(0, 10);
  const initialEndTime = searchParams.get("endTime") || "10:00";

  const defaultBranchId = rentalConfig?.branches[0]?.id || "";
  const initialPickupBranch = searchParams.get("pickupBranch") || defaultBranchId;
  const initialReturnBranch = searchParams.get("returnBranch") || defaultBranchId;

  // Form State
  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === selectedVehicleId) ?? null;
  const selectedCategory = selectedVehicle
    ? categories.find((category) => category.id === selectedVehicle.categoryId) ?? null
    : null;
  const previewData = selectedVehicle && selectedCategory ? {
    id: selectedVehicle.id,
    name: formatRentalVehicleTitle(selectedVehicle),
    description: selectedVehicle.categoryName,
    photoUrls: buildRentalVehiclePhotoUrls(selectedVehicle.photoUrls, selectedCategory.photoUrls),
    photoDetails: { ...selectedCategory.photoDetails, ...selectedVehicle.photoDetails },
    location: selectedVehicle.location,
    dailyRate: selectedCategory.dailyRate,
    depositAmount: selectedCategory.depositAmount,
    currency: selectedCategory.currency,
    specs: selectedCategory.specs,
  } : null;
  const showCategoryPreview = Boolean(previewLabels && previewData);
  const useTwoColumnLayout = Boolean(showCategoryPreview && (isProfileBookingPage || isWebsiteBookingPage));
  const [startDate, setStartDate] = useState(initialStartDate);
  const [startTime, setStartTime] = useState(initialStartTime);
  const [endDate, setEndDate] = useState(initialEndDate);
  const [endTime, setEndTime] = useState(initialEndTime);
  const [pickupBranchId, setPickupBranchId] = useState(initialPickupBranch);
  const [returnBranchId, setReturnBranchId] = useState(initialReturnBranch);

  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [driverLicenseNumber, setDriverLicenseNumber] = useState("");
  const [driverLicenseCountry, setDriverLicenseCountry] = useState("US");
  const [driverDob, setDriverDob] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>("online");
  const [hp, setHp] = useState("");

  // Live Quote & UI State
  const [quote, setQuote] = useState<RentalQuote | null>(null);
  const [availableAlternatives, setAvailableAlternatives] = useState<PublicRentalVehicle[] | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [isQuoteLoading, setIsQuoteLoading] = useState(false);
  const [isSubmitting, startSubmit] = useTransition();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [completedBooking, setCompletedBooking] = useState<{
    bookingNumber: string;
    lookupToken: string;
    confirmationMode: "approval" | "instant";
  } | null>(null);

  const branches = rentalConfig?.branches || [];
  const settings = rentalConfig?.settings;
  const requireLicenseDob = settings?.requireLicenseDob ?? true;
  const minDriverAge = settings?.minDriverAge ?? 21;
  const showPaymentChoice = settings
    ? offersPaymentChoice({
        paymentPolicy: settings.paymentPolicy,
        allowPayAtPickup: settings.allowPayAtPickup,
      })
    : false;
  const useServerQuoteErrors = !labels;
  const formatMoney = (amount: number, currency: string) => {
    if (!currencyLocale) return `$${amount.toFixed(2)}`;
    try {
      return new Intl.NumberFormat(currencyLocale, { style: "currency", currency }).format(amount);
    } catch {
      return `${currency} ${amount.toFixed(2)}`;
    }
  };

  const chooseVehicle = (id: string) => {
    setSubmitError(null);
    const next = new URL(window.location.href);
    next.searchParams.set("vehicle", id);
    next.searchParams.delete("category");
    router.replace(`${next.pathname}${next.search}${next.hash}`, { scroll: false });
  };

  // Recalculate the category-rate quote for this exact car and date range.
  useEffect(() => {
    if (!rentalConfig?.organizerId || !rentalConfig?.businessId || !selectedVehicle || !startDate || !endDate) {
      setQuote(null);
      setQuoteError(null);
      setIsQuoteLoading(false);
      setAvailableAlternatives(null);
      return;
    }

    const startsAt = new Date(`${startDate}T${startTime}:00`).toISOString();
    const endsAt = new Date(`${endDate}T${endTime}:00`).toISOString();

    if (new Date(endsAt) <= new Date(startsAt)) {
      setQuote(null);
      setIsQuoteLoading(false);
      setQuoteError(copy.dateRangeError);
      return;
    }

    let active = true;
    setQuote(null);
    setIsQuoteLoading(true);
    setQuoteError(null);
    setAvailableAlternatives(null);

    getRentalQuote({
      organizerId: rentalConfig.organizerId,
      businessId: rentalConfig.businessId,
      vehicleId: selectedVehicle.id,
      startsAt,
      endsAt,
    }).then((res) => {
      if (!active) return;
      setIsQuoteLoading(false);
      if (res.quote) {
        setQuote(res.quote);
      } else {
        setQuote(null);
        const quoteErrorLabel = res.error === "Invalid date range."
          ? copy.quoteErrors.invalidDates
          : res.error === "Vehicle category not found."
            ? copy.quoteErrors.categoryNotFound
            : res.error === "Vehicle unavailable for selected dates."
              ? copy.quoteErrors.vehicleUnavailable
            : res.error?.startsWith("Too many requests")
              ? copy.quoteErrors.rateLimited
              : copy.quoteUnavailable;
        setQuoteError(useServerQuoteErrors ? res.error || copy.quoteUnavailable : quoteErrorLabel);
        if (res.error === "Vehicle unavailable for selected dates.") {
          getAvailablePublicRentalVehicles({
            organizerId: rentalConfig.organizerId,
            businessId: rentalConfig.businessId,
            currentVehicleId: selectedVehicle.id,
            categoryId: selectedVehicle.categoryId,
            startsAt,
            endsAt,
          }).then((alternatives) => { if (active) setAvailableAlternatives(alternatives); });
        }
      }
    }).catch(() => {
      if (!active) return;
      setIsQuoteLoading(false);
      setQuote(null);
      setQuoteError(copy.quoteUnavailable);
    });

    return () => {
      active = false;
    };
  }, [rentalConfig?.organizerId, rentalConfig?.businessId, selectedVehicle, startDate, startTime, endDate, endTime, copy, useServerQuoteErrors]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!rentalConfig?.organizerId || !rentalConfig?.businessId) {
      setSubmitError(copy.systemConfigurationError);
      return;
    }
    if (!selectedVehicle) {
      setSubmitError(copy.noVehicles);
      return;
    }

    const startsAt = new Date(`${startDate}T${startTime}:00`).toISOString();
    const endsAt = new Date(`${endDate}T${endTime}:00`).toISOString();

    startSubmit(async () => {
      try {
        const result = await submitPublicRentalBooking({
          organizerId: rentalConfig.organizerId,
          businessId: rentalConfig.businessId,
          vehicleId: selectedVehicle.id,
          siteSlug,
          startsAt,
          endsAt,
          pickupBranchId: pickupBranchId || null,
          returnBranchId: returnBranchId || null,
          customerName,
          customerEmail,
          customerPhone: customerPhone || null,
          driverLicenseNumber: driverLicenseNumber || null,
          driverLicenseCountry: driverLicenseCountry || null,
          driverDob: driverDob || null,
          termsAccepted,
          hp,
          ...(showPaymentChoice ? { paymentChoice } : {}),
        });

        if (!result.success) {
          const message = result.error === "vehicle_conflict"
            ? copy.bookedDates
            : result.error ? copy.actionErrors[result.error] : undefined;
          if (result.error === "vehicle_conflict") {
            const alternatives = await getAvailablePublicRentalVehicles({
              organizerId: rentalConfig.organizerId,
              businessId: rentalConfig.businessId,
              currentVehicleId: selectedVehicle.id,
              categoryId: selectedVehicle.categoryId,
              startsAt,
              endsAt,
            });
            setAvailableAlternatives(alternatives);
          }
          const localizedMessage = message
            ?.replace("{minAge}", String(minDriverAge))
            ?.replace("{hours}", String(settings?.minNoticeHours ?? 2));
          setSubmitError(localizedMessage || (labels ? copy.submitFailure : result.message || copy.submitFailure));
          return;
        }

        if (result.confirmationMode === "instant" && result.checkoutUrl) {
          window.location.href = result.checkoutUrl;
          return;
        }

        if (result.bookingNumber && result.lookupToken) {
          setCompletedBooking({
            bookingNumber: result.bookingNumber,
            lookupToken: result.lookupToken,
            confirmationMode: result.confirmationMode || "approval",
          });
        }
      } catch {
        setSubmitError(copy.submitFailure);
      }
    });
  };

  if (!rentalConfig?.enabled) {
    return null;
  }

  // Success view (Approval mode or completed instant request)
  if (completedBooking) {
    const businessHome = businessHomeHref || (siteSlug ? `/site/${siteSlug}` : null);
    const businessLabel = rentalConfig?.businessName || "business";
    return (
      <section id="rental-booking-form" className="w-full max-w-3xl mx-auto py-8 sm:py-10 px-4 sm:px-6">
        {businessHome && (
          <div className="mb-4">
            <Link
              href={businessHome}
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-zinc-600 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 dark:text-zinc-400 dark:hover:text-zinc-100 motion-reduce:transition-none"
            >
              <ArrowLeftIcon className="h-4 w-4" />
              {businessHomeLabel || copy.backToBusiness.replace("{businessName}", businessLabel)}
            </Link>
          </div>
        )}
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-8 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950">
            <CheckIcon className="h-7 w-7 text-emerald-600 dark:text-emerald-400" />
          </div>

          {isProfileBookingPage ? (
            <h1 className="mt-4 text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              {completedBooking.confirmationMode === "instant" ? copy.confirmedTitle : copy.requestTitle}
            </h1>
          ) : (
            <h2 className="mt-4 text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            {completedBooking.confirmationMode === "instant"
              ? copy.confirmedTitle
              : copy.requestTitle}
            </h2>
          )}

          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
            {completedBooking.confirmationMode === "instant"
            ? copy.confirmedDescription
              : copy.requestDescription}
          </p>

          <div className="mt-6 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 p-4 inline-block text-left">
            <div className="text-xs uppercase font-semibold text-zinc-400">{copy.bookingReference}</div>
            <div className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
              {completedBooking.bookingNumber}
            </div>
          </div>

          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href={`/rentals/lookup/${completedBooking.lookupToken}`}
              className="min-h-12 w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-800 transition motion-reduce:transition-none"
            >
              <span>{copy.viewBooking}</span>
              <ArrowRightIcon className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const businessHome = businessHomeHref || (siteSlug ? `/site/${siteSlug}` : null);
  const businessLabel = rentalConfig?.businessName || "business";
  const moreVehicles = selectedVehicle
    ? availableAlternatives ?? (quoteError === copy.quoteErrors.vehicleUnavailable
      ? []
      : orderRentalVehicleAlternatives(vehicles, selectedVehicle.id, selectedVehicle.categoryId, 6))
    : [];
  const vehicleHref = (vehicle: PublicRentalVehicle) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("vehicle", vehicle.id);
    params.delete("category");
    return `${pathname}?${params.toString()}`;
  };
  const moreVehicleTheme = isWebsiteBookingPage
    ? {
        card: "border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-[var(--ps-accent)] focus-visible:ring-[var(--ps-accent)] focus-visible:ring-offset-[var(--ps-surface)]",
        title: "text-[var(--ps-text)]",
        price: "text-[var(--ps-muted)]",
        image: "bg-[var(--ps-neutral)]",
      }
    : {
        card: "border-zinc-200 bg-white hover:border-brand-700 focus-visible:ring-brand-700 focus-visible:ring-offset-white dark:border-zinc-800 dark:bg-zinc-900 dark:focus-visible:ring-offset-zinc-900",
        title: "text-zinc-900 dark:text-zinc-100",
        price: "text-zinc-600 dark:text-zinc-300",
        image: "bg-zinc-100 dark:bg-zinc-800",
      };
  return (
    <section id="rental-booking-form" className={`w-full ${isProfileBookingPage || (isWebsiteBookingPage && showCategoryPreview) ? "max-w-7xl" : "max-w-3xl"} mx-auto py-8 sm:py-10 px-4 sm:px-6 lg:px-8`}>
      {businessHome && (
        <div className="mb-4">
          <Link
            href={businessHome}
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-zinc-600 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 dark:text-zinc-400 dark:hover:text-zinc-100 motion-reduce:transition-none"
          >
            <ArrowLeftIcon className="h-4 w-4" />
            {businessHomeLabel || copy.backToBusiness.replace("{businessName}", businessLabel)}
          </Link>
        </div>
      )}
      <div className={`mb-8 ${isProfileBookingPage ? "text-left" : "text-center"}`}>
        {isProfileBookingPage ? (
          <h1 className="break-words text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-100 sm:text-3xl">
            {formHeading}
          </h1>
        ) : (
          <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl">
            {formHeading}
          </h2>
        )}
        {formSubheading && (
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            {formSubheading}
          </p>
        )}
      </div>

      <div className={useTwoColumnLayout ? "grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:items-start" : ""}>
        {useTwoColumnLayout && previewLabels && (
          <div className="min-w-0 lg:sticky lg:top-6 lg:self-start">
            <VehicleCategoryPreview
              key={selectedVehicle?.id ?? "no-vehicle"}
              category={previewData}
              labels={previewLabels}
              currencyLocale={currencyLocale || "en-US"}
              websiteTheme={isWebsiteBookingPage}
            />
          </div>
        )}
        <div className={useTwoColumnLayout ? "min-w-0" : ""}>
      {policies && Object.values(policies).some((value) => typeof value === "string" && value.trim()) && (
        <div className="mb-7 space-y-4 border-b border-zinc-200 pb-6 dark:border-zinc-800">
          {policies.rentalTerms?.trim() && (
            <section aria-labelledby="rental-terms-heading">
              <h3 id="rental-terms-heading" className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {policyLabels?.rentalTerms}
              </h3>
              <p className="mt-1 whitespace-pre-line text-sm leading-6 text-zinc-700 dark:text-zinc-300">{policies.rentalTerms}</p>
            </section>
          )}
          {policies.depositPolicy?.trim() && (
            <section aria-labelledby="rental-deposit-policy-heading">
              <h3 id="rental-deposit-policy-heading" className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {policyLabels?.depositPolicy}
              </h3>
              <p className="mt-1 whitespace-pre-line text-sm leading-6 text-zinc-700 dark:text-zinc-300">{policies.depositPolicy}</p>
            </section>
          )}
          {policies.cancellationPolicy?.trim() && (
            <section aria-labelledby="rental-cancellation-policy-heading">
              <h3 id="rental-cancellation-policy-heading" className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {policyLabels?.cancellationPolicy}
              </h3>
              <p className="mt-1 whitespace-pre-line text-sm leading-6 text-zinc-700 dark:text-zinc-300">{policies.cancellationPolicy}</p>
            </section>
          )}
        </div>
      )}

      {submitError && (
        <div role="alert" aria-live="assertive" className="mb-6 flex min-h-12 items-center gap-2.5 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertIcon className="h-5 w-5 shrink-0 text-rose-600" />
          <span>{submitError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Honeypot field for bot protection */}
        <div className="hidden" aria-hidden="true">
          <label htmlFor={hpId}>{copy.leaveEmpty}</label>
          <input
            id={hpId}
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={hp}
            onChange={(e) => setHp(e.target.value)}
          />
        </div>

        {/* Step 1: Vehicle & Schedule Selection */}
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 space-y-5 sm:p-6">
          <div className="flex items-center gap-2 text-base font-bold text-zinc-900 dark:text-zinc-100">
            <CarIcon className="h-5 w-5 text-brand-700" />
            <span>{copy.stepVehicle}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {!selectedVehicle && (
              <div className="sm:col-span-2" aria-labelledby={`${hpId}-vehicle-chooser-heading`}>
                <h3 id={`${hpId}-vehicle-chooser-heading`} className="mb-3 text-sm font-semibold text-zinc-800 dark:text-zinc-200">{copy.chooseVehicle}</h3>
                {chooserVehicles.length === 0 ? (
                  <p className="min-h-20 border-y border-zinc-200 py-6 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">{copy.noVehicles}</p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {chooserVehicles.map((vehicle) => {
                      const vehicleCategory = categories.find((category) => category.id === vehicle.categoryId);
                      const name = formatRentalVehicleTitle(vehicle);
                      return (
                        <button key={vehicle.id} type="button" onClick={() => chooseVehicle(vehicle.id)} className="flex min-h-20 min-w-0 items-center gap-3 rounded-xl border border-zinc-300 bg-white p-3 text-left transition-colors hover:border-brand-700 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 motion-reduce:transition-none">
                          {vehicle.photoUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={vehicle.photoUrl} alt="" className="h-14 w-20 shrink-0 rounded-lg object-cover" loading="lazy" />
                          ) : <span className="h-14 w-20 shrink-0 rounded-lg bg-zinc-100 dark:bg-zinc-800" aria-hidden="true" />}
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-sm font-bold text-zinc-900 dark:text-zinc-100">{name}</span>
                            <span className="mt-0.5 block text-xs text-zinc-600 dark:text-zinc-300">{vehicle.categoryName}</span>
                            {vehicle.location && <span className="mt-1 flex min-w-0 items-center gap-1 text-xs text-zinc-600 dark:text-zinc-300"><MapPinIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{copy.location}: {vehicle.location}</span></span>}
                            {vehicleCategory && <span className="mt-0.5 block text-xs font-semibold text-zinc-800 dark:text-zinc-200">{copy.fromDailyRate.replace("{price}", formatMoney(vehicleCategory.dailyRate, vehicleCategory.currency || rentalConfig?.currency || "USD"))}</span>}
                          </span>
                          <span className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-brand-700 px-3 text-xs font-semibold text-white">{copy.chooseCar}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Pickup Location */}
            <div>
              <label htmlFor={`${hpId}-pickup-branch`} className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                <MapPinIcon className="h-4 w-4 text-brand-700" />
                {copy.pickupLocation}
              </label>
              <select
                id={`${hpId}-pickup-branch`}
                value={pickupBranchId}
                onChange={(e) => {
                  setPickupBranchId(e.target.value);
                  if (!returnBranchId) setReturnBranchId(e.target.value);
                }}
                className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              >
                {branches.length === 0 ? (
                  <option value="">{copy.mainDepot}</option>
                ) : (
                  branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label} {b.city ? `(${b.city})` : ""}
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Return Location */}
            <div>
              <label htmlFor={`${hpId}-return-branch`} className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                <MapPinIcon className="h-4 w-4 text-brand-700" />
                {copy.returnLocation}
              </label>
              <select
                id={`${hpId}-return-branch`}
                value={returnBranchId}
                onChange={(e) => setReturnBranchId(e.target.value)}
                className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              >
                {branches.length === 0 ? (
                  <option value="">{copy.mainDepot}</option>
                ) : (
                  branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label} {b.city ? `(${b.city})` : ""}
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Pickup Date & Time */}
            <div className="min-w-0">
              <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                <CalendarIcon className="h-4 w-4 text-brand-700" aria-hidden="true" />
                {copy.pickupDate} &amp; {copy.pickupTime}
              </p>
              <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
                <input
                  aria-label={copy.pickupDate}
                  type="date"
                  value={startDate}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-2 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 sm:px-3"
                />
                <input
                  aria-label={copy.pickupTime}
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-2 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
              </div>
            </div>

            {/* Return Date & Time */}
            <div className="min-w-0">
              <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                <ClockIcon className="h-4 w-4 text-brand-700" aria-hidden="true" />
                {copy.returnDate} &amp; {copy.returnTime}
              </p>
              <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
                <input
                  aria-label={copy.returnDate}
                  type="date"
                  value={endDate}
                  min={startDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-2 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 sm:px-3"
                />
                <input
                  aria-label={copy.returnTime}
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-2 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Step 2: Driver & Contact Information */}
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 space-y-5">
            <div className="flex items-center gap-2 text-base font-bold text-zinc-900 dark:text-zinc-100">
            <ShieldIcon className="h-5 w-5 text-brand-700" />
              <span>{copy.stepDriver}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor={`${hpId}-customer-name`} className="mb-1 block text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                {copy.fullName} <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${hpId}-customer-name`}
                type="text"
                required
                placeholder={copy.namePlaceholder}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </div>

            <div>
              <label htmlFor={`${hpId}-customer-email`} className="mb-1 block text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                {copy.email} <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${hpId}-customer-email`}
                type="email"
                required
                placeholder={copy.emailPlaceholder}
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </div>

            <div>
              <label htmlFor={`${hpId}-customer-phone`} className="mb-1 block text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                {copy.phone}
              </label>
              <input
                id={`${hpId}-customer-phone`}
                type="tel"
                placeholder={copy.phonePlaceholder}
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </div>

            {requireLicenseDob && (
              <>
                <div>
                  <label htmlFor={`${hpId}-license-number`} className="mb-1 block text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                    {copy.licenseNumber} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id={`${hpId}-license-number`}
                    type="text"
                    required
                    placeholder={copy.licensePlaceholder}
                    value={driverLicenseNumber}
                    onChange={(e) => setDriverLicenseNumber(e.target.value)}
                    className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label htmlFor={`${hpId}-license-country`} className="mb-1 block text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                    {copy.issuingCountry}
                  </label>
                  <input
                    id={`${hpId}-license-country`}
                    type="text"
                    maxLength={3}
                    placeholder={copy.countryPlaceholder}
                    value={driverLicenseCountry}
                    onChange={(e) => setDriverLicenseCountry(e.target.value.toUpperCase())}
                    className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>

                <div>
                  <label htmlFor={`${hpId}-driver-dob`} className="mb-1 block text-sm font-semibold text-zinc-700 dark:text-zinc-300">
              {copy.dateOfBirth.replace("{age}", String(minDriverAge)).replace("{minAge}", String(minDriverAge))} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id={`${hpId}-driver-dob`}
                    type="date"
                    required
                    value={driverDob}
                    onChange={(e) => setDriverDob(e.target.value)}
                    className="min-h-11 w-full min-w-0 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 shadow-xs focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                </div>
              </>
            )}
          </div>
        </div>

        {/* Step 3: Quote Summary & Terms Agreement */}
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900 space-y-5 sm:p-6">
          <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
            {copy.stepSummary}
          </h3>

          {quoteError ? (
            <p role="alert" className="min-h-12 py-3 text-sm text-rose-700 dark:text-rose-300">{quoteError}</p>
          ) : quote ? (
            <div className="space-y-3 rounded-xl bg-zinc-50 p-4 dark:bg-zinc-800/60 text-sm">
              <div className="flex justify-between items-center text-zinc-600 dark:text-zinc-300">
                <span>{copy.duration}</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {quote.days} {quote.days === 1 ? copy.day : copy.days} ({quote.billingBoundary === "rolling_24h" ? copy.rollingDays : copy.calendarDays})
                </span>
              </div>
              <div className="flex justify-between items-center text-zinc-600 dark:text-zinc-300">
                <span>{copy.dailyRate}</span>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {formatMoney(quote.dailyRate, quote.currency)}
                </span>
              </div>
              <div className="border-t border-zinc-200 dark:border-zinc-700 pt-2 flex justify-between items-baseline">
                <span className="font-bold text-base text-zinc-900 dark:text-zinc-100">
                  {copy.rentalTotal}
                </span>
                <span className="text-2xl font-extrabold text-brand-700 dark:text-brand-400">
                  {formatMoney(quote.rentalAmount, quote.currency)}
                </span>
              </div>

              {/* Deposit notice */}
              {quote.depositRequiredAmount > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-300 mt-2">
                  <span className="font-bold">{copy.deposit}</span> {formatMoney(quote.depositRequiredAmount, quote.currency)} {copy.depositDescription}
                </div>
              )}
            </div>
          ) : isQuoteLoading ? (
            <p role="status" className="flex min-h-12 items-center text-sm text-zinc-600 dark:text-zinc-300">{copy.calculatingQuote}</p>
          ) : (
            <div className="min-h-12" aria-hidden="true" />
          )}

          {/* Terms checkbox */}
          <div className="flex items-start gap-3 pt-2">
            <input
            id={`${hpId}-terms-accepted`}
              type="checkbox"
              required
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0 rounded border-zinc-300 text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 dark:border-zinc-700"
            />
            <label htmlFor={`${hpId}-terms-accepted`} className="min-h-11 py-1 text-sm leading-6 text-zinc-700 dark:text-zinc-300">
              {copy.terms.replace("{minAge}", String(minDriverAge))}
            </label>
          </div>

          {showPaymentChoice && (
            <fieldset className="space-y-3 pt-2">
              <legend className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {copy.paymentChoiceLabel}
              </legend>
              <div className="space-y-2">
                <label
                  htmlFor={`${hpId}-payment-choice-online`}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-800 dark:border-zinc-700 dark:text-zinc-200"
                >
                  <input
                    id={`${hpId}-payment-choice-online`}
                    type="radio"
                    name={`${hpId}-payment-choice`}
                    value="online"
                    required
                    checked={paymentChoice === "online"}
                    onChange={() => setPaymentChoice("online")}
                    className="h-4 w-4 shrink-0 border-zinc-300 text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 dark:border-zinc-600"
                  />
                  <span>{copy.paymentChoiceOnline}</span>
                </label>
                <label
                  htmlFor={`${hpId}-payment-choice-pickup`}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-800 dark:border-zinc-700 dark:text-zinc-200"
                >
                  <input
                    id={`${hpId}-payment-choice-pickup`}
                    type="radio"
                    name={`${hpId}-payment-choice`}
                    value="pickup"
                    checked={paymentChoice === "pickup"}
                    onChange={() => setPaymentChoice("pickup")}
                    className="h-4 w-4 shrink-0 border-zinc-300 text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 dark:border-zinc-600"
                  />
                  <span>{copy.paymentChoicePickup}</span>
                </label>
              </div>
            </fieldset>
          )}

          <div className="pt-4">
            <button
              type="submit"
              disabled={isSubmitting || isQuoteLoading || !quote}
              className="min-h-12 w-full inline-flex items-center justify-center gap-2 rounded-xl bg-brand-700 px-6 py-3 text-sm font-semibold text-white shadow-xs hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 disabled:opacity-50 transition motion-reduce:transition-none"
            >
              {isSubmitting ? (
                copy.processing
              ) : settings?.confirmationMode === "instant" ? (
                copy.secureCheckout
              ) : (
                copy.submitRequest
              )}
            </button>
          </div>
        </div>
      </form>
      {selectedVehicle && moreVehicles.length > 0 && (
        <section aria-labelledby={`${hpId}-more-vehicles`} className="mt-8 border-t border-zinc-200 pt-6 dark:border-zinc-800">
          <h3 id={`${hpId}-more-vehicles`} className="text-lg font-bold text-zinc-900 dark:text-zinc-100">{quoteError === copy.quoteErrors.vehicleUnavailable ? copy.bookedDates : copy.moreVehicles}</h3>
          <div className="mt-4 grid grid-cols-1 items-stretch gap-3 min-[420px]:grid-cols-2 md:grid-cols-3">
            {moreVehicles.slice(0, 6).map((vehicle) => {
              const category = categories.find((candidate) => candidate.id === vehicle.categoryId);
              const title = formatRentalVehicleTitle(vehicle);
              return (
                <Link key={vehicle.id} href={vehicleHref(vehicle)} className={`flex h-full min-h-11 min-w-0 flex-col overflow-hidden rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 motion-reduce:transition-none ${moreVehicleTheme.card}`}>
                  <span className={`relative block aspect-[4/3] w-full overflow-hidden ${moreVehicleTheme.image}`}>
                    {vehicle.photoUrl ? (
                      <Image src={vehicle.photoUrl} alt={vehicle.photoDetails?.[vehicle.photoUrl]?.alt?.trim() || title} fill unoptimized sizes="(max-width: 767px) 46vw, (max-width: 1279px) 30vw, 24vw" loading="lazy" draggable={false} className="object-cover" />
                    ) : null}
                  </span>
                  <span className="flex min-h-16 min-w-0 flex-1 flex-col justify-center p-2">
                    <span className={`block truncate text-sm font-semibold ${moreVehicleTheme.title}`} title={title}>{title}</span>
                    {vehicle.location && <span className={`mt-1 flex min-w-0 items-center gap-1 truncate text-xs ${moreVehicleTheme.price}`}><MapPinIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{copy.location}: {vehicle.location}</span></span>}
                    {category && <span className={`mt-0.5 block truncate text-xs font-medium ${moreVehicleTheme.price}`}>{copy.fromDailyRate.replace("{price}", formatMoney(category.dailyRate, category.currency || rentalConfig?.currency || "USD"))}</span>}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}
        </div>
      </div>
    </section>
  );
}
