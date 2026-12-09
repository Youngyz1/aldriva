import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { safeImageSrc } from "@/lib/image-url";
import { buildPublicItemPhotoDetails, buildPublicItemPhotoUrls } from "@/lib/item-photo-gallery.mjs";
import {
  getAvailableVehicleIdsForCategory,
  listPublicRentalCategories,
  type PublicRentalCategory,
  type PublicRentalVehicle,
} from "@/lib/actions/rental-public";
import {
  formatRentalVehicleTitle,
  isBookablePublicRentalVehicle,
  mapPublicRentalVehicle,
  readPublicRentalLocationResult,
  resolveRentalVehicleLocation,
} from "@/lib/rental-public-vehicles.mjs";
import type { RentalPhotoDetails } from "@/lib/rental-photo-details.mjs";
import { formatMoney } from "@/lib/money";
import { DEFAULT_SITE_TIMEZONE } from "@/lib/date-timezone";
import { isValidBusinessTimezone } from "@/lib/business-profile-details.mjs";
import { zonedTimeToUtc } from "@/lib/reservation-slots";
import {
  normalizeRentalSearchText,
  parseRentalSearchParams,
  serializeRentalSearchParams,
  validateRentalSearchDates,
  type RentalSearchParams,
} from "@/lib/rental-search-rules.mjs";
import {
  buildCatalogPageHref,
  catalogValuesEqual,
  getCatalogHiddenParams,
  matchesCatalogSearch,
  paginateCatalogResults,
  parseCatalogSectionParams,
  uniqueCatalogValues,
  type CatalogHiddenParam,
  type CatalogSection,
} from "@/lib/catalog-search-rules.mjs";
import {
  BUSINESS_PROFILE_RENTAL_LIMIT,
  buildBusinessProfileOfferingAction,
  buildBusinessProfileHref,
  getExplicitBusinessProfileCurrency,
  normalizeBusinessProfileCurrency,
  resolveBusinessProfileOfferingPrice,
} from "@/lib/business-profile-offerings-rules.mjs";

export type BusinessProfileOfferingType = "products" | "services" | "menu" | "rentals";
export type BusinessProfileOfferingActionKind = "product" | "service" | "menu" | "rental" | "whatsapp" | "call";

export interface BusinessProfileOffering {
  id: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  photoUrls?: string[];
  photoDetails?: Record<string, RentalPhotoDetails>;
  location?: string | null;
  eyebrow?: string | null;
  categoryId?: string;
  categoryName?: string;
  make?: string;
  year?: number;
  transmission?: string;
  seats?: number;
  priceKind: "amount" | "contact" | "hidden";
  priceText?: string;
  priceIsFrom?: boolean;
  availability: "available" | "soldOut" | "booking";
  action: { kind: BusinessProfileOfferingActionKind; href: string } | null;
}

export interface BusinessProfileOfferingGroup {
  type: BusinessProfileOfferingType;
  items: BusinessProfileOffering[];
  filters?: BusinessProfileOfferingFilters;
  rentalSearch?: RentalSearchView;
}

export interface BusinessProfileOfferingFilters {
  q: string;
  city: string;
  category: string;
  page: number;
  totalCount: number;
  totalPages: number;
  categories: string[];
  cities: string[];
  hiddenParams: CatalogHiddenParam[];
  action: string;
  resetHref: string;
  previousHref: string | null;
  nextHref: string | null;
}

export interface RentalSearchView {
  actionHref: string;
  previousHref: string | null;
  nextHref: string | null;
  filters: RentalSearchParams;
  cities: string[];
  categories: Array<{ id: string; name: string }>;
  makes: string[];
  resultCount: number;
  displayCount: number;
  hasMore: boolean;
  totalPages: number;
  dateError: boolean;
  hasDateFilter: boolean;
}

type ContactAction = { kind: string; href: string | null };
type WebsiteInfo = { slug: string; publishedPages: string[]; currency: string | null } | null;
type CatalogEntry = { offering: BusinessProfileOffering; searchFields: string[]; category?: string | null; city?: string | null };
type CatalogSearchSource = Record<string, string | string[] | undefined>;

function isMissingSchema(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  if (candidate.code === "42P01" || candidate.code === "42703" || candidate.code === "PGRST204") return true;
  return typeof candidate.message === "string" &&
    (candidate.message.includes("does not exist") || candidate.message.includes("schema cache"));
}

function cleanText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function publicPrice(
  type: BusinessProfileOfferingType,
  amount: unknown,
  itemCurrency: unknown,
  siteCurrency: string | null,
  locale: string,
) {
  const price = resolveBusinessProfileOfferingPrice(type, amount, itemCurrency, siteCurrency);
  if (price.kind !== "amount") return price;
  return {
    kind: "amount" as const,
    text: formatMoney(price.amount, price.currency, locale),
    from: price.from,
  };
}

function makeOffering(
  type: BusinessProfileOfferingType,
  row: Record<string, unknown>,
  options: {
    image: unknown;
    photoUrls?: string[];
    photoDetails?: Record<string, RentalPhotoDetails>;
    location?: string | null;
    description: unknown;
    amount: unknown;
    itemCurrency?: unknown;
    siteCurrency: string | null;
    locale: string;
    businessSlug?: string;
    website: WebsiteInfo;
    contactActions: ContactAction[];
    enquiryMessage: (name: string) => string;
    availability: BusinessProfileOffering["availability"];
    eyebrow?: unknown;
    categoryId?: unknown;
    categorySlug?: unknown;
    categoryName?: unknown;
    make?: unknown;
    year?: unknown;
    transmission?: unknown;
    seats?: unknown;
    rentalDates?: { start: string; end: string };
  },
): BusinessProfileOffering | null {
  const title = cleanText(row.name) || cleanText(row.title);
  const id = cleanText(row.id);
  if (!title || !id) return null;
  const item = {
    id,
    slug: cleanText(row.slug),
    categoryId: cleanText(options.categoryId),
    categorySlug: cleanText(options.categorySlug),
  };
  const action = buildBusinessProfileOfferingAction({
    type,
    item,
    locale: options.locale,
    businessSlug: options.businessSlug,
    website: options.website,
    contactActions: options.contactActions,
    enquiryMessage: options.enquiryMessage(title),
    rentalDates: options.rentalDates,
  });
  const price = publicPrice(type, options.amount, options.itemCurrency, options.siteCurrency, options.locale);
  return {
    id,
    title,
    description: cleanText(options.description),
    imageUrl: safeImageSrc(typeof options.image === "string" ? options.image : null),
    ...(options.photoUrls ? { photoUrls: options.photoUrls } : {}),
    ...(options.photoDetails ? { photoDetails: options.photoDetails } : {}),
    ...(options.location ? { location: options.location } : {}),
    eyebrow: cleanText(options.eyebrow),
    priceKind: price.kind,
    ...(price.kind === "amount" ? { priceText: price.text, priceIsFrom: price.from } : {}),
    availability: options.availability,
    ...(type === "rentals" ? {
      categoryId: cleanText(options.categoryId) || undefined,
      categoryName: cleanText(options.categoryName) || undefined,
      make: cleanText(options.make) || undefined,
      year: typeof options.year === "number" ? options.year : undefined,
      transmission: cleanText(options.transmission) || undefined,
      seats: typeof options.seats === "number" && Number.isFinite(options.seats) ? options.seats : undefined,
    } : {}),
    action,
  };
}

async function getWebsite(admin: ReturnType<typeof createSupabaseAdmin>, organizerId: string | null): Promise<WebsiteInfo> {
  if (!organizerId) return null;
  try {
    const { data, error } = await admin
      .from("tenant_websites")
      .select("id, slug, metadata")
      .eq("tenant_id", organizerId)
      .eq("status", "published")
      .maybeSingle();
    if (error || !data || typeof data.slug !== "string" || !data.slug) return null;
    let publishedPages: string[] = [];
    try {
      const result = await admin
        .from("website_pages")
        .select("slug")
        .eq("website_id", data.id)
        .eq("status", "published")
        .in("slug", ["services", "menu", "book"]);
      if (!result.error && Array.isArray(result.data)) {
        publishedPages = result.data.flatMap((row: { slug?: unknown }) =>
          typeof row.slug === "string" ? [row.slug] : [],
        );
      }
    } catch {
      // A published website without a confirmed public route uses the safe enquiry fallback.
    }
    return { slug: data.slug, publishedPages, currency: getExplicitBusinessProfileCurrency(data.metadata) };
  } catch {
    return null;
  }
}

function makeCatalogGroup(
  type: CatalogSection,
  entries: CatalogEntry[],
  sourceParams: CatalogSearchSource,
  pathname: string,
): BusinessProfileOfferingGroup | null {
  if (!entries.length) return null;
  const categories = uniqueCatalogValues(entries.map((entry) => entry.category ?? ""));
  const cities = type === "services" ? uniqueCatalogValues(entries.map((entry) => entry.city ?? "")) : [];
  const parsed = parseCatalogSectionParams(sourceParams, type);
  const selectedCategory = parsed.category
    ? categories.find((value) => catalogValuesEqual(value, parsed.category)) ?? ""
    : "";
  const selectedCity = parsed.city
    ? cities.find((value) => catalogValuesEqual(value, parsed.city)) ?? ""
    : "";
  const filtered = entries.filter((entry) =>
    matchesCatalogSearch(parsed.q, entry.searchFields) &&
    (!selectedCategory || catalogValuesEqual(entry.category, selectedCategory)) &&
    (!selectedCity || catalogValuesEqual(entry.city, selectedCity)),
  );
  const result = paginateCatalogResults(filtered.map((entry) => entry.offering), parsed.page);
  const currentFilters = { q: parsed.q, city: selectedCity, category: selectedCategory, page: result.page };
  const pageHref = (page: number) => buildCatalogPageHref(sourceParams, type, currentFilters, page, {
    pathname,
    anchor: type,
  });
  return {
    type,
    items: result.items,
    filters: {
      ...currentFilters,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      categories,
      cities,
      hiddenParams: getCatalogHiddenParams(sourceParams, type),
      action: `${pathname}#${type}`,
      resetHref: buildCatalogPageHref(sourceParams, type, { q: "", city: "", category: "", page: 1 }, 1, {
        pathname,
        anchor: type,
      }),
      previousHref: result.page > 1 ? pageHref(result.page - 1) : null,
      nextHref: result.page < result.totalPages ? pageHref(result.page + 1) : null,
    },
  };
}

async function getProducts(admin: ReturnType<typeof createSupabaseAdmin>, businessId: string, options: {
  locale: string; website: WebsiteInfo; contactActions: ContactAction[]; enquiryMessage: (name: string) => string;
}, searchParams: CatalogSearchSource, pathname: string): Promise<BusinessProfileOfferingGroup | null> {
  try {
    const { data, error } = await admin
      .from("products")
      .select("id, business_id, name, slug, description, category, images, cover_image_url, photo_details, status")
      .eq("business_id", businessId)
      .in("status", ["active", "out_of_stock"])
      .order("created_at", { ascending: false });
    if (error || !Array.isArray(data)) return null;
    const entries = data.flatMap((row: Record<string, unknown>) => {
      const sourceImages = Array.isArray(row.images) ? row.images : [];
      const photoUrls = buildPublicItemPhotoUrls(sourceImages, row.cover_image_url);
      const photoDetails = buildPublicItemPhotoDetails(row.photo_details, photoUrls);
      const offering = makeOffering("products", row, {
        image: photoUrls[0] || null,
        photoUrls,
        photoDetails,
        description: row.description,
        amount: null,
        siteCurrency: null,
        locale: options.locale,
        website: options.website,
        contactActions: options.contactActions,
        enquiryMessage: options.enquiryMessage,
        availability: row.status === "out_of_stock" ? "soldOut" : "available",
      });
      return offering ? [{
        offering,
        category: typeof row.category === "string" ? row.category : null,
        searchFields: [row.name, row.description].filter((value): value is string => typeof value === "string"),
      }] : [];
    });
    return makeCatalogGroup("products", entries, searchParams, pathname);
  } catch {
    return null;
  }
}

async function getServices(
  admin: ReturnType<typeof createSupabaseAdmin>, organizerId: string, options: {
    businessId: string;
    businessLocation?: { address?: string | null; city?: string | null; state?: string | null; country?: string | null };
    website: WebsiteInfo; contactActions: ContactAction[]; locale: string; enquiryMessage: (name: string) => string;
  },
  searchParams: CatalogSearchSource,
  pathname: string,
): Promise<BusinessProfileOfferingGroup | null> {
  try {
    const select = "id, slug, title, category_id, summary, description, price, image_url, image_urls, photo_details, hero_image_url, location_label, address_line, city, region, country, latitude, longitude, position, is_active";
    const result = await admin
      .from("services")
      .select(select)
      .eq("organizer_id", organizerId)
      .eq("is_active", true)
      .order("position", { ascending: true });
    let serviceRows = result.data as Record<string, unknown>[] | null;
    let serviceError = result.error;
    if (result.error && isMissingSchema(result.error)) {
      const fallback = await admin
        .from("services")
        .select("id, slug, title, price, image_url, is_active")
        .eq("organizer_id", organizerId)
        .eq("is_active", true);
      serviceRows = fallback.data as Record<string, unknown>[] | null;
      serviceError = fallback.error;
    }
    if (serviceError || !Array.isArray(serviceRows)) return null;
    const { data: mainBranch } = await admin
      .from("business_branches")
      .select("address, city, state, country")
      .eq("business_id", options.businessId)
      .eq("is_main", true)
      .eq("status", "active")
      .maybeSingle();
    const categoryIds = [...new Set(serviceRows.flatMap((row: Record<string, unknown>) =>
      typeof row.category_id === "string" ? [row.category_id] : [],
    ))];
    const serviceCategories = new Map<string, { slug: string | null; name: string | null }>();
    if (categoryIds.length) {
      try {
        const categories = await admin
          .from("service_categories")
          .select("id, slug, name, is_active")
          .eq("organizer_id", organizerId)
          .in("id", categoryIds);
        if (!categories.error && Array.isArray(categories.data)) {
          for (const category of categories.data) {
            if (typeof category.id === "string") serviceCategories.set(category.id, {
              slug: typeof category.slug === "string" ? category.slug : null,
              name: typeof category.name === "string" ? category.name : null,
            });
          }
        }
      } catch {
        // Service cards remain visible; a missing category only disables its direct route.
      }
    }
    const entries = serviceRows.flatMap((row: Record<string, unknown>) => {
      const categoryId = typeof row.category_id === "string" ? row.category_id : null;
      const category = categoryId ? serviceCategories.get(categoryId) : null;
      const categoryName = category?.name ?? null;
      const branch = mainBranch as Record<string, unknown> | null;
      const city = cleanText(row.city) || cleanText(branch?.city) || cleanText(options.businessLocation?.city);
      const region = cleanText(row.region) || cleanText(branch?.state) || cleanText(options.businessLocation?.state);
      const country = cleanText(row.country) || cleanText(branch?.country) || cleanText(options.businessLocation?.country);
      const resolvedCity = resolveRentalVehicleLocation({ city, region, country }, null, null);
      const amount = row.price;
      const photoUrls = buildPublicItemPhotoUrls(
        [...(Array.isArray(row.image_urls) ? row.image_urls : []), row.hero_image_url],
        row.image_url,
      );
      const photoDetails = buildPublicItemPhotoDetails(row.photo_details, photoUrls);
      const offering = makeOffering("services", row, {
        image: photoUrls[0] || null,
        photoUrls,
        photoDetails,
        location: resolvedCity,
        description: row.summary || row.description,
        amount,
        siteCurrency: options.website?.currency ?? null,
        locale: options.locale,
        website: options.website,
        contactActions: options.contactActions,
        enquiryMessage: options.enquiryMessage,
        availability: "available",
        categoryId,
        categorySlug: category?.slug,
      });
      const location = resolvedCity;
      return offering ? [{
        offering,
        city: location,
        searchFields: [row.title, row.summary, categoryName, location]
          .filter((value): value is string => typeof value === "string"),
      }] : [];
    });
    return makeCatalogGroup("services", entries, searchParams, pathname);
  } catch {
    return null;
  }
}

async function getMenuItems(
  admin: ReturnType<typeof createSupabaseAdmin>, organizerId: string, options: {
    website: WebsiteInfo; contactActions: ContactAction[]; locale: string; enquiryMessage: (name: string) => string;
  },
  searchParams: CatalogSearchSource,
  pathname: string,
): Promise<BusinessProfileOfferingGroup | null> {
  try {
    const sectionsResult = await admin
      .from("menu_sections")
      .select("id, name, is_active, position")
      .eq("organizer_id", organizerId)
      .eq("is_active", true)
      .order("position", { ascending: true });
    if (sectionsResult.error || !Array.isArray(sectionsResult.data) || !sectionsResult.data.length) return null;
    const sectionNames = new Map<string, string>();
    for (const section of sectionsResult.data) {
      if (typeof section.id === "string" && typeof section.name === "string") sectionNames.set(section.id, section.name);
    }
    const sectionIds = [...sectionNames.keys()];
    const itemsResult = await admin
      .from("menu_items")
      .select("id, organizer_id, section_id, name, description, price, promo_price, is_sold_out, image_url, image_urls, photo_details, is_active, position")
      .eq("organizer_id", organizerId)
      .in("section_id", sectionIds)
      .eq("is_active", true)
      .order("position", { ascending: true });
    if (itemsResult.error || !Array.isArray(itemsResult.data)) return null;
    const entries = itemsResult.data.flatMap((row: Record<string, unknown>) => {
      const sectionName = typeof row.section_id === "string" ? sectionNames.get(row.section_id) ?? null : null;
      const promo = Number(row.promo_price);
      const regular = Number(row.price);
      const amount = Number.isFinite(promo) && promo > 0 && (!Number.isFinite(regular) || promo < regular)
        ? promo
        : row.price;
      const photoUrls = buildPublicItemPhotoUrls(row.image_urls, row.image_url);
      const photoDetails = buildPublicItemPhotoDetails(row.photo_details, photoUrls);
      const offering = makeOffering("menu", row, {
        image: photoUrls[0] || null,
        photoUrls,
        photoDetails,
        description: row.description,
        amount,
        siteCurrency: options.website?.currency ?? null,
        locale: options.locale,
        website: options.website,
        contactActions: options.contactActions,
        enquiryMessage: options.enquiryMessage,
        availability: row.is_sold_out === true ? "soldOut" : "available",
        eyebrow: sectionName,
      });
      return offering ? [{
        offering,
        category: sectionName,
        searchFields: [row.name, row.description].filter((value): value is string => typeof value === "string"),
      }] : [];
    });
    return makeCatalogGroup("menu", entries, searchParams, pathname);
  } catch {
    return null;
  }
}

const RENTAL_SEARCH_READ_PAGE_SIZE = 500;
const RENTAL_SEARCH_AVAILABILITY_CONCURRENCY = 4;

async function readAllBookableRentalVehicles(
  admin: ReturnType<typeof createSupabaseAdmin>,
  organizerId: string,
  businessId: string,
  categories: PublicRentalCategory[],
  businessLocation: { city?: string | null; state?: string | null; country?: string | null },
  requestedVehicleId?: string,
): Promise<PublicRentalVehicle[]> {
  if (!categories.length) return [];
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const categoryIds = [...categoryById.keys()];
  const fullProjection = "id, business_id, organizer_id, category_id, branch_id, make, model, year, color, photo_url, photo_urls, photo_details, city, region, country, status, is_active";
  const fallbackProjection = "id, business_id, organizer_id, category_id, branch_id, make, model, year, color, city, region, country, status, is_active";

  const readPages = async (projection: string) => {
    const rows: Array<Record<string, unknown>> = [];
    for (let offset = 0; ; offset += RENTAL_SEARCH_READ_PAGE_SIZE) {
      let query = admin
        .from("vehicles")
        .select(projection)
        .eq("organizer_id", organizerId)
        .eq("business_id", businessId)
        .eq("is_active", true)
        .in("status", ["available", "rented"])
        .in("category_id", categoryIds)
        .order("make", { ascending: true })
        .order("model", { ascending: true })
        .order("year", { ascending: false })
        .order("id", { ascending: true });
      if (requestedVehicleId) query = query.eq("id", requestedVehicleId);
      const result = await query.range(offset, offset + RENTAL_SEARCH_READ_PAGE_SIZE - 1);
      if (result.error || !Array.isArray(result.data)) {
        return { rows: [] as Array<Record<string, unknown>>, error: result.error ?? new Error("Invalid rental search result") };
      }
      rows.push(...result.data as unknown as Array<Record<string, unknown>>);
      if (requestedVehicleId || result.data.length < RENTAL_SEARCH_READ_PAGE_SIZE) return { rows, error: null };
    }
  };

  let vehicleResult = await readPages(fullProjection);
  if (vehicleResult.error && isMissingSchema(vehicleResult.error)) {
    vehicleResult = await readPages(fallbackProjection);
  }
  if (vehicleResult.error) return [];

  const rows = vehicleResult.rows;
  const branchIds = [...new Set(rows.flatMap((row) => typeof row.branch_id === "string" ? [row.branch_id] : []))];
  const [branchResult, businessResult] = await Promise.allSettled([
    branchIds.length
      ? admin.from("business_branches").select("id, city, state, country").in("id", branchIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    admin.from("businesses").select("city, state, country").eq("id", businessId).maybeSingle(),
  ]);
  const branchRows = readPublicRentalLocationResult(branchResult, "branch");
  const branchById = new Map((Array.isArray(branchRows) ? branchRows : []).map((branch: Record<string, unknown>) => [String(branch.id), branch]));
  const resolvedBusiness = readPublicRentalLocationResult(businessResult, "business") as Record<string, unknown> | null;
  const businessSource = resolvedBusiness || businessLocation;

  return rows.flatMap((vehicle) => {
    const category = categoryById.get(String(vehicle.category_id));
    if (!category || !isBookablePublicRentalVehicle(vehicle, businessId, organizerId)) return [];
    const mapped = mapPublicRentalVehicle(vehicle, category, {
      branch: typeof vehicle.branch_id === "string" ? branchById.get(vehicle.branch_id) : null,
      business: businessSource,
    });
    return mapped ? [mapped as PublicRentalVehicle] : [];
  });
}

export async function getBusinessProfileRentalVehicleById(
  organizerId: string,
  businessId: string,
  vehicleId: string,
  businessLocation: { city?: string | null; state?: string | null; country?: string | null } = {},
): Promise<PublicRentalVehicle | null> {
  if (!vehicleId || vehicleId.length > 128) return null;
  try {
    const admin = createSupabaseAdmin();
    const categories = (await listPublicRentalCategories(organizerId, businessId))
      .filter((category) => category.businessId === businessId);
    const vehicles = await readAllBookableRentalVehicles(admin, organizerId, businessId, categories, businessLocation, vehicleId);
    return vehicles[0] ?? null;
  } catch {
    return null;
  }
}

function vehicleTransmission(vehicle: PublicRentalVehicle): string {
  const value = typeof vehicle.specs?.transmission === "string" ? vehicle.specs.transmission.trim().toLowerCase() : "";
  return value === "manual" ? "manual" : "automatic";
}

function vehicleSeats(vehicle: PublicRentalVehicle): number {
  const seats = Number(vehicle.specs?.seats);
  return Number.isFinite(seats) && seats > 0 ? seats : 5;
}

async function getAvailableIdsByCategory(
  admin: ReturnType<typeof createSupabaseAdmin>,
  organizerId: string,
  businessId: string,
  categoryIdCandidates: string[],
  startsAt: string,
  endsAt: string,
): Promise<Set<string>> {
  const categoryIds = [...new Set(categoryIdCandidates)];
  const availableIds = new Set<string>();
  for (let offset = 0; offset < categoryIds.length; offset += RENTAL_SEARCH_AVAILABILITY_CONCURRENCY) {
    const batch = categoryIds.slice(offset, offset + RENTAL_SEARCH_AVAILABILITY_CONCURRENCY);
    const results = await Promise.all(batch.map(async (categoryId) => {
      try {
        return await getAvailableVehicleIdsForCategory(admin, { organizerId, businessId, categoryId, startsAt, endsAt });
      } catch {
        return new Set<string>();
      }
    }));
    for (const ids of results) for (const id of ids) availableIds.add(id);
  }
  return availableIds;
}

async function getRentals(
  admin: ReturnType<typeof createSupabaseAdmin>,
  organizerId: string,
  businessId: string,
  options: {
    businessSlug?: string; website: WebsiteInfo; contactActions: ContactAction[]; locale: string; enquiryMessage: (name: string) => string;
    businessLocation?: { city?: string | null; state?: string | null; country?: string | null };
    businessTimezone?: string | null;
    searchParams?: Record<string, string | string[] | undefined>;
  },
) {
  try {
    const categories = (await listPublicRentalCategories(organizerId, businessId))
      .filter((category) => category.businessId === businessId);
    const vehicles = await readAllBookableRentalVehicles(admin, organizerId, businessId, categories, options.businessLocation || {});
    if (!vehicles.length) return null;

    const allItems = vehicles.flatMap((vehicle) => {
      const title = formatRentalVehicleTitle(vehicle);
      const offering = makeOffering("rentals", { id: vehicle.id, name: title }, {
        image: vehicle.photoUrl,
        description: null,
        amount: vehicle.dailyRate,
        itemCurrency: normalizeBusinessProfileCurrency(vehicle.currency),
        siteCurrency: null,
        locale: options.locale,
        businessSlug: options.businessSlug,
        website: options.website,
        contactActions: options.contactActions,
        enquiryMessage: options.enquiryMessage,
        availability: "booking",
        eyebrow: vehicle.categoryName,
        categoryId: vehicle.categoryId,
        categoryName: vehicle.categoryName,
        make: vehicle.make,
        year: vehicle.year,
        transmission: vehicleTransmission(vehicle),
        seats: vehicleSeats(vehicle),
      });
      return offering ? [{ ...offering, photoUrls: vehicle.photoUrls, photoDetails: vehicle.photoDetails, location: vehicle.location }] : [];
    });

    const cityByNormalized = new Map<string, string>();
    for (const item of allItems) {
      const city = item.location?.trim();
      const normalized = normalizeRentalSearchText(city);
      if (city && normalized && !cityByNormalized.has(normalized)) cityByNormalized.set(normalized, city);
    }
    const cities = [...cityByNormalized.values()].sort((left, right) => left.localeCompare(right));
    const categoryById = new Map<string, string>();
    for (const item of allItems) if (item.categoryId && item.categoryName) categoryById.set(item.categoryId, item.categoryName);
    const categoryOptions = [...categoryById].map(([id, name]) => ({ id, name }));
    const makes = [...new Set(allItems.map((item) => item.make).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b));

    const requested = parseRentalSearchParams(options.searchParams);
    const filters: RentalSearchParams = {
      ...requested,
      city: cities.find((city) => normalizeRentalSearchText(city) === normalizeRentalSearchText(requested.city)) || "",
      category: categoryById.has(requested.category) ? requested.category : "",
      make: makes.find((make) => normalizeRentalSearchText(make) === normalizeRentalSearchText(requested.make)) || "",
    };
    const beforeDates = allItems.filter((item) => {
      if (filters.city && normalizeRentalSearchText(item.location) !== normalizeRentalSearchText(filters.city)) return false;
      if (filters.category && item.categoryId !== filters.category) return false;
      if (filters.make && normalizeRentalSearchText(item.make) !== normalizeRentalSearchText(filters.make)) return false;
      if (filters.transmission && (item.transmission || "automatic") !== filters.transmission) return false;
      if (filters.seats && (item.seats || 5) < filters.seats) return false;
      if (filters.q) {
        const query = normalizeRentalSearchText(filters.q);
        const searchable = normalizeRentalSearchText([item.title, item.make, item.categoryName, item.location].filter(Boolean).join(" "));
        if (!searchable.includes(query)) return false;
      }
      return true;
    });

    const timeZone = options.businessTimezone && isValidBusinessTimezone(options.businessTimezone)
      ? options.businessTimezone
      : DEFAULT_SITE_TIMEZONE;
    let dateValidation = validateRentalSearchDates({ start: requested.start, end: requested.end, timeZone });
    if (dateValidation.hasDateFilter) {
      const startMs = zonedTimeToUtc(dateValidation.start, "10:00", timeZone);
      const endMs = zonedTimeToUtc(dateValidation.end, "10:00", timeZone);
      if (startMs === null || endMs === null) {
        dateValidation = { valid: false, hasDateFilter: false, error: "malformed", start: "", end: "" };
      }
    }
    filters.start = dateValidation.start;
    filters.end = dateValidation.end;

    let filtered = beforeDates;
    if (dateValidation.hasDateFilter) {
      const startMs = zonedTimeToUtc(dateValidation.start, "10:00", timeZone);
      const endMs = zonedTimeToUtc(dateValidation.end, "10:00", timeZone);
      if (startMs !== null && endMs !== null) {
        const availableIds = await getAvailableIdsByCategory(
          admin,
          organizerId,
          businessId,
          beforeDates.flatMap((item) => item.categoryId ? [item.categoryId] : []),
          new Date(startMs).toISOString(),
          new Date(endMs).toISOString(),
        );
        filtered = beforeDates.filter((item) => availableIds.has(item.id));
      }
    }

    const resultCount = filtered.length;
    const displayCount = Math.min(resultCount, BUSINESS_PROFILE_RENTAL_LIMIT);
    const totalPages = Math.max(1, Math.ceil(displayCount / 24));
    filters.page = Math.min(filters.page, totalPages) as 1 | 2;
    const cappedItems = filtered.slice(0, BUSINESS_PROFILE_RENTAL_LIMIT);
    const pageItems = cappedItems.slice((filters.page - 1) * 24, filters.page * 24);
    const rentalDates = dateValidation.hasDateFilter
      ? { start: dateValidation.start, end: dateValidation.end }
      : undefined;
    const rentalItems = pageItems.flatMap((item) => {
      const vehicle = vehicles.find((candidate) => candidate.id === item.id);
      if (!vehicle) return [];
      const offering = makeOffering("rentals", { id: vehicle.id, name: item.title }, {
        image: vehicle.photoUrl,
        description: null,
        amount: vehicle.dailyRate,
        itemCurrency: normalizeBusinessProfileCurrency(vehicle.currency),
        siteCurrency: null,
        locale: options.locale,
        businessSlug: options.businessSlug,
        website: options.website,
        contactActions: options.contactActions,
        enquiryMessage: options.enquiryMessage,
        availability: "booking",
        eyebrow: vehicle.categoryName,
        categoryId: vehicle.categoryId,
        categoryName: vehicle.categoryName,
        make: vehicle.make,
        year: vehicle.year,
        transmission: vehicleTransmission(vehicle),
        seats: vehicleSeats(vehicle),
        rentalDates,
      });
      return offering ? [{
        ...offering,
        photoUrls: vehicle.photoUrls,
        photoDetails: vehicle.photoDetails,
        location: vehicle.location,
      }] : [];
    });

    const actionHref = options.businessSlug ? buildBusinessProfileHref(options.locale, options.businessSlug) : "";
    const pageHref = (page: number) => {
      const query = serializeRentalSearchParams(filters, page);
      return query ? `${actionHref}?${query}` : actionHref;
    };
    return {
      items: rentalItems,
      rentalSearch: {
        actionHref,
        previousHref: filters.page > 1 ? pageHref(filters.page - 1) : null,
        nextHref: filters.page < totalPages ? pageHref(filters.page + 1) : null,
        filters,
        cities,
        categories: categoryOptions,
        makes,
        resultCount,
        displayCount,
        hasMore: resultCount > BUSINESS_PROFILE_RENTAL_LIMIT,
        totalPages,
        dateError: !dateValidation.valid,
        hasDateFilter: dateValidation.hasDateFilter,
      } satisfies RentalSearchView,
    };
  } catch {
    return null;
  }
}

export async function getBusinessProfileOfferings(options: {
  businessId: string;
  businessSlug?: string;
  organizerId: string | null;
  locale: string;
  contactActions: ContactAction[];
  enquiryMessage: (name: string) => string;
  businessLocation?: { address?: string | null; city?: string | null; state?: string | null; country?: string | null };
  searchParams?: CatalogSearchSource;
  catalogPath?: string;
  businessTimezone?: string | null;
}): Promise<BusinessProfileOfferingGroup[]> {
  let admin: ReturnType<typeof createSupabaseAdmin>;
  try {
    admin = createSupabaseAdmin();
  } catch {
    return [];
  }

  const website = await getWebsite(admin, options.organizerId);
  const shared = {
    businessId: options.businessId,
    businessLocation: options.businessLocation,
    businessSlug: options.businessSlug,
    website,
    contactActions: options.contactActions,
    locale: options.locale,
    enquiryMessage: options.enquiryMessage,
  };
  const searchParams = options.searchParams ?? {};
  const catalogPath = options.catalogPath ?? "";
  const [products, services, menu, rentalsResult] = await Promise.all([
    getProducts(admin, options.businessId, shared, searchParams, catalogPath),
    options.organizerId ? getServices(admin, options.organizerId, shared, searchParams, catalogPath) : Promise.resolve(null),
    options.organizerId ? getMenuItems(admin, options.organizerId, shared, searchParams, catalogPath) : Promise.resolve(null),
    options.organizerId ? getRentals(admin, options.organizerId, options.businessId, {
      ...shared,
      businessLocation: options.businessLocation,
      businessTimezone: options.businessTimezone,
      searchParams,
    }) : Promise.resolve(null),
  ]);

  const groups: BusinessProfileOfferingGroup[] = ([
    products,
    services,
    menu,
    rentalsResult ? { type: "rentals" as const, items: rentalsResult.items, rentalSearch: rentalsResult.rentalSearch } : null,
  ]).filter((group): group is BusinessProfileOfferingGroup => Boolean(group));
  return groups.filter((group) => group.items.length > 0 || Boolean(group.filters) || (group.type === "rentals" && Boolean(group.rentalSearch)));
}
