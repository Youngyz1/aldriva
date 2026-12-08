const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const fs = require("node:fs");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../..");

require.extensions[".ts"] = function compileTs(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

let currentAdmin;
const originalLoad = Module._load;
Module._load = function loadAdminStub(request, parent, isMain) {
  if (request === "@/lib/supabase-admin") return { createSupabaseAdmin: () => currentAdmin };
  return originalLoad.call(this, request, parent, isMain);
};
const { getBusinessProfileOfferings } = require("@/lib/business-profile-offerings");
Module._load = originalLoad;

class Query {
  constructor(table, data, error, calls) {
    this.table = table;
    this.data = data;
    this.error = error;
    this.calls = calls;
    this.filters = [];
    this.limitValue = null;
    this.orders = [];
    this.selectValue = null;
    calls.push(this);
  }
  select(value) { this.selectValue = value; return this; }
  eq(column, value) { this.filters.push({ kind: "eq", column, value }); return this; }
  in(column, values) { this.filters.push({ kind: "in", column, values }); return this; }
  order(column, options) { this.orders.push({ column, options }); return this; }
  limit(value) { this.limitValue = value; return this; }
  result() {
    if (this.error) return { data: null, error: this.error };
    let data = [...this.data];
    for (const filter of this.filters) {
      if (filter.kind === "eq") data = data.filter((row) => row[filter.column] === filter.value);
      else data = data.filter((row) => filter.values.includes(row[filter.column]));
    }
    for (const order of [...this.orders].reverse()) {
      data.sort((a, b) => {
        const left = a[order.column];
        const right = b[order.column];
        const compare = typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left ?? "").localeCompare(String(right ?? ""));
        return order.options?.ascending === false ? -compare : compare;
      });
    }
    if (this.limitValue !== null) data = data.slice(0, this.limitValue);
    return { data, error: null };
  }
  maybeSingle() {
    const result = this.result();
    return Promise.resolve({ data: result.data?.[0] ?? null, error: result.error });
  }
  then(resolve, reject) { return Promise.resolve(this.result()).then(resolve, reject); }
}

function mockAdmin(tables = {}, errors = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      return new Query(table, tables[table] || [], errors[table] || null, calls);
    },
  };
}

const defaultOptions = {
  businessId: "biz-1",
  organizerId: null,
  locale: "en",
  contactActions: [],
  enquiryMessage: (name) => `Interested in ${name}`,
};

test("public offering reads use active visibility filters and explicit projections", async () => {
  currentAdmin = mockAdmin({
    products: [
      { id: "p1", business_id: "biz-1", name: "Live", slug: "live", status: "active", images: [] },
      { id: "p2", business_id: "biz-1", name: "Sold out", slug: "sold-out", status: "out_of_stock", stock_quantity: 0, images: [] },
      { id: "p3", business_id: "biz-1", name: "Draft", slug: "draft", status: "draft", images: [] },
    ],
    vehicle_categories: [
      { id: "r1", business_id: "biz-1", name: "Compact", is_active: true, daily_rate: 80, currency: "USD" },
      { id: "r2", business_id: "biz-1", name: "Draft category", is_active: false, daily_rate: 70, currency: "USD" },
      { id: "r3", business_id: "biz-2", name: "Another business", is_active: true, daily_rate: 70, currency: "USD" },
    ],
    services: [{ id: "s1", organizer_id: "org-1", title: "Consultation", slug: "consultation", is_active: true, price: 100 }],
    service_categories: [],
    menu_sections: [{ id: "sec1", name: "Dinner", organizer_id: "org-1", is_active: true, position: 1 }],
    menu_items: [
      { id: "m1", organizer_id: "org-1", section_id: "sec1", name: "Soup", is_active: true, is_sold_out: true, price: 12 },
      { id: "m2", organizer_id: "org-1", section_id: "sec1", name: "Draft dish", is_active: false, price: 10 },
    ],
  });
  const groups = await getBusinessProfileOfferings({ ...defaultOptions, businessSlug: "business-one", organizerId: "org-1" });
  const byType = Object.fromEntries(groups.map((group) => [group.type, group.items]));
  assert.deepEqual(byType.products.map((item) => item.title), ["Live", "Sold out"]);
  assert.deepEqual(byType.services.map((item) => item.title), ["Consultation"]);
  assert.deepEqual(byType.menu.map((item) => item.title), ["Soup"]);
  assert.equal(byType.menu[0].availability, "soldOut", "sold-out menu items remain visible");
  assert.deepEqual(byType.rentals.map((item) => item.title), ["Compact"]);

  const query = (table) => currentAdmin.calls.find((call) => call.table === table);
  const products = query("products");
  assert.equal(products.filters.find((filter) => filter.column === "business_id").value, "biz-1");
  assert.deepEqual(products.filters.find((filter) => filter.column === "status").values, ["active", "out_of_stock"]);
  const services = query("services");
  assert.ok(services.filters.some((filter) => filter.column === "organizer_id" && filter.value === "org-1"));
  assert.ok(services.filters.some((filter) => filter.column === "is_active" && filter.value === true));
  const sections = query("menu_sections");
  const menuItems = query("menu_items");
  assert.ok(sections.filters.some((filter) => filter.column === "is_active" && filter.value === true));
  assert.ok(menuItems.filters.some((filter) => filter.column === "organizer_id" && filter.value === "org-1"));
  assert.ok(menuItems.filters.some((filter) => filter.column === "is_active" && filter.value === true));
  const rentals = query("vehicle_categories");
  assert.ok(rentals.filters.some((filter) => filter.column === "business_id" && filter.value === "biz-1"));
  assert.ok(rentals.filters.some((filter) => filter.column === "is_active" && filter.value === true));
  for (const call of currentAdmin.calls) assert.ok(call.selectValue && call.selectValue !== "*", `${call.table} must use an explicit select list`);
});

test("offering reader caps each type at 12 and skips organizer queries when organizer is null", async () => {
  const productRows = Array.from({ length: 16 }, (_, index) => ({
    id: `p${index}`, business_id: "biz-1", name: `Product ${index}`, slug: `product-${index}`, status: "active", images: [],
  }));
  const rentalRows = Array.from({ length: 15 }, (_, index) => ({
    id: `r${index}`, business_id: "biz-1", name: `Rental ${index}`, is_active: true, daily_rate: 40, currency: "USD",
  }));
  currentAdmin = mockAdmin({ products: productRows, vehicle_categories: rentalRows });
  const groups = await getBusinessProfileOfferings(defaultOptions);
  assert.equal(groups.find((group) => group.type === "products").items.length, 12);
  assert.equal(groups.find((group) => group.type === "rentals").items.length, 12);
  assert.ok(currentAdmin.calls.filter((call) => ["products", "vehicle_categories"].includes(call.table)).every((call) => call.limitValue === 12));
  assert.ok(!currentAdmin.calls.some((call) => ["tenant_websites", "website_pages", "services", "service_categories", "menu_sections", "menu_items"].includes(call.table)));
  assert.equal(groups[0].items[0].action.href, "/en/products/product-0");
  assert.equal(groups[0].items[0].priceKind, "hidden", "product prices do not trigger or display Stripe lookups");
});

test("service and menu queries also cap public cards at 12 per type", async () => {
  currentAdmin = mockAdmin({
    services: Array.from({ length: 15 }, (_, index) => ({
      id: `s${index}`, organizer_id: "org-1", title: `Service ${index}`, slug: `service-${index}`, is_active: true,
    })),
    service_categories: [],
    menu_sections: [{ id: "sec1", organizer_id: "org-1", name: "Menu", is_active: true, position: 0 }],
    menu_items: Array.from({ length: 15 }, (_, index) => ({
      id: `m${index}`, organizer_id: "org-1", section_id: "sec1", name: `Dish ${index}`, is_active: true,
    })),
  });
  const groups = await getBusinessProfileOfferings({ ...defaultOptions, organizerId: "org-1" });
  assert.equal(groups.find((group) => group.type === "services").items.length, 12);
  assert.equal(groups.find((group) => group.type === "menu").items.length, 12);
  assert.ok(currentAdmin.calls.filter((call) => ["services", "menu_items"].includes(call.table)).every((call) => call.limitValue === 12));
});

test("site currency controls service and menu prices; an explicit rental currency enables from pricing", async () => {
  currentAdmin = mockAdmin({
    tenant_websites: [{ id: "web-1", tenant_id: "org-1", slug: "shop", status: "published", metadata: { storefront: { currency: "NGN" } } }],
    website_pages: [{ website_id: "web-1", slug: "services", status: "published" }, { website_id: "web-1", slug: "menu", status: "published" }, { website_id: "web-1", slug: "book", status: "published" }],
    services: [{ id: "s1", title: "Repair", slug: "repair", organizer_id: "org-1", is_active: true, price: 5000, category_id: null }],
    menu_sections: [{ id: "sec1", name: "Main", organizer_id: "org-1", is_active: true }],
    menu_items: [{ id: "m1", organizer_id: "org-1", section_id: "sec1", name: "Rice", is_active: true, price: 1500 }],
    vehicle_categories: [{ id: "r1", business_id: "biz-1", name: "Sedan", is_active: true, daily_rate: 200, currency: "USD" }],
  });
  const groups = await getBusinessProfileOfferings({ ...defaultOptions, businessSlug: "business-one", organizerId: "org-1", contactActions: [] });
  const item = (type) => groups.find((group) => group.type === type).items[0];
  assert.equal(item("services").priceKind, "amount");
  assert.match(item("services").priceText, /NGN|₦/);
  assert.equal(item("menu").priceKind, "amount");
  assert.equal(item("rentals").priceIsFrom, true);
  assert.match(item("rentals").priceText, /USD|\$/);
  assert.equal(item("services").action.href, "/site/shop/services/repair");
  assert.equal(item("menu").action.href, "/site/shop/menu");
  assert.equal(item("rentals").action.href, "/businesses/business-one/rent?category=r1");

  currentAdmin = mockAdmin({
    tenant_websites: [{ id: "web-1", tenant_id: "org-1", slug: "shop", status: "published", metadata: {} }],
    website_pages: [{ website_id: "web-1", slug: "services", status: "published" }],
    services: [{ id: "s1", title: "Repair", slug: "repair", organizer_id: "org-1", is_active: true, price: 5000 }],
  });
  const withoutCurrency = await getBusinessProfileOfferings({ ...defaultOptions, organizerId: "org-1" });
  assert.equal(withoutCurrency[0].items[0].priceKind, "contact");
});

test("website details, fallback enquiries, and call fallback map to existing actions", async () => {
  const {
    buildBusinessProfileOfferingAction,
    buildBusinessProfileHref,
    buildBusinessRentalBookingHref,
    resolveBusinessProfileOfferingPrice,
  } = await import("../business-profile-offerings-rules.mjs");
  const website = { slug: "site", publishedPages: ["services", "menu", "book"] };
  assert.deepEqual(buildBusinessProfileOfferingAction({ type: "products", item: { slug: "lamp" }, locale: "fr" }), {
    kind: "product", href: "/fr/products/lamp",
  });
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "services", item: { slug: "cut", categoryId: "cat1", categorySlug: "hair" }, website,
  }), { kind: "service", href: "/site/site/services/hair/cut" });
  assert.deepEqual(buildBusinessProfileOfferingAction({ type: "menu", item: { id: "item1" }, website }), {
    kind: "menu", href: "/site/site/menu",
  });
  assert.deepEqual(buildBusinessProfileOfferingAction({ type: "rentals", item: { id: "class1" }, businessSlug: "my-business", locale: "fr", website }), {
    kind: "rental", href: "/fr/businesses/my-business/rent?category=class1",
  });
  assert.deepEqual(buildBusinessProfileOfferingAction({ type: "rentals", item: { id: "class1" }, website }), {
    kind: "rental", href: "/site/site/book?category=class1",
  });
  assert.equal(buildBusinessProfileHref("en", "my business"), "/businesses/my%20business");
  assert.equal(buildBusinessRentalBookingHref("fr", "my-business", "category/1"), "/fr/businesses/my-business/rent?category=category%2F1");
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "services", item: { slug: "cut" }, contactActions: [{ kind: "whatsapp", href: "https://wa.me/123" }, { kind: "call", href: "tel:+123" }], enquiryMessage: "Interested in Cut",
  }), { kind: "whatsapp", href: "https://wa.me/123?text=Interested+in+Cut" });
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "menu", item: { id: "item1" }, contactActions: [{ kind: "call", href: "tel:+123" }],
  }), { kind: "call", href: "tel:+123" });
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "rentals", item: { id: "r1" }, businessSlug: "rental-company", locale: "en",
  }), { kind: "rental", href: "/businesses/rental-company/rent?category=r1" });
  assert.equal(buildBusinessProfileOfferingAction({ type: "rentals", item: { id: "r1" } }), null);
  assert.equal(buildBusinessProfileOfferingAction({
    type: "menu", item: { id: "item1" }, contactActions: [{ kind: "whatsapp", href: "http://wa.me/123" }],
  }), null, "unsafe WhatsApp schemes are rejected");

  assert.deepEqual(resolveBusinessProfileOfferingPrice("products", 10, "USD", "USD"), { kind: "hidden" });
  assert.deepEqual(resolveBusinessProfileOfferingPrice("services", 100, null, "NGN"), {
    kind: "amount", amount: 100, currency: "NGN", from: false,
  });
  assert.deepEqual(resolveBusinessProfileOfferingPrice("services", 100, null, "ZZZ"), { kind: "contact" });
  assert.deepEqual(resolveBusinessProfileOfferingPrice("rentals", 80, "USD", null), {
    kind: "amount", amount: 80, currency: "USD", from: true,
  });
});

test("profile rental page handles visibility, missing settings, disabled booking, and category preselection", async () => {
  const {
    filterBusinessRentalCategories,
    getInitialRentalCategoryId,
    mapVehicleCategoryPreview,
    resolveBusinessRentalBookingAvailability,
  } = await import("../business-profile-rental-booking.mjs");
  const categories = [
    { id: "r1", businessId: "biz-1", isActive: true },
    { id: "r1-draft", businessId: "biz-1", isActive: false },
    { id: "r2", businessId: "biz-2" },
  ];
  const visibleCategories = filterBusinessRentalCategories(categories, "biz-1");
  assert.deepEqual(visibleCategories.map((category) => category.id), ["r1"]);

  assert.deepEqual(resolveBusinessRentalBookingAvailability({
    businessIsPublic: true,
    hasOrganizer: true,
    isRentalBusiness: true,
    settingsAvailable: false,
    categories: visibleCategories,
  }), { state: "unavailable", reason: "settings" });
  assert.deepEqual(resolveBusinessRentalBookingAvailability({
    businessIsPublic: true,
    hasOrganizer: true,
    isRentalBusiness: false,
    settingsAvailable: true,
    categories: visibleCategories,
  }), { state: "unavailable", reason: "disabled" });
  assert.deepEqual(resolveBusinessRentalBookingAvailability({
    businessIsPublic: true,
    hasOrganizer: true,
    isRentalBusiness: true,
    settingsAvailable: true,
    categories: [],
  }), { state: "unavailable", reason: "categories" });
  assert.deepEqual(resolveBusinessRentalBookingAvailability({
    businessIsPublic: false,
    hasOrganizer: true,
    isRentalBusiness: true,
    settingsAvailable: true,
    categories: visibleCategories,
  }), { state: "not_found" });
  assert.deepEqual(resolveBusinessRentalBookingAvailability({
    businessIsPublic: true,
    hasOrganizer: true,
    isRentalBusiness: true,
    settingsAvailable: true,
    categories: visibleCategories,
  }), { state: "ready" });

  assert.equal(getInitialRentalCategoryId("r1", visibleCategories), "r1");
  assert.equal(getInitialRentalCategoryId("r2", visibleCategories), "r1", "foreign or inactive category params fall back to the visible category");
  assert.equal(getInitialRentalCategoryId(null, []), "");

  const preview = mapVehicleCategoryPreview({
    id: "r1",
    name: "Executive sedan",
    description: "Comfortable city travel.",
    photoUrl: "https://media.example/sedan.jpg",
    dailyRate: 120,
    depositAmount: 400,
    currency: "eur",
    specs: { seats: 5, transmission: "automatic", doors: 4, luggage: 2, ac: true, privateNote: "omit" },
  });
  assert.deepEqual(preview, {
    id: "r1",
    name: "Executive sedan",
    description: "Comfortable city travel.",
    photos: ["https://media.example/sedan.jpg"],
    specs: [
      { key: "seats", value: 5 },
      { key: "transmission", value: "automatic" },
      { key: "doors", value: 4 },
      { key: "luggage", value: 2 },
      { key: "ac", value: true },
    ],
    dailyRate: 120,
    depositAmount: 400,
    currency: "EUR",
  });
});

test("vehicle category preview supports missing and multiple photos", async () => {
  const { mapVehicleCategoryPreview } = await import("../business-profile-rental-booking.mjs");
  const { getPhotoGalleryState } = await import("../photo-gallery-model.mjs");
  const noPhoto = mapVehicleCategoryPreview({ id: "r1", name: "No photo", currency: "USD" });
  assert.deepEqual(noPhoto.photos, []);
  assert.deepEqual(getPhotoGalleryState(noPhoto.photos.length), {
    hasPhotos: false,
    hasNavigation: false,
    currentIndex: 0,
    counter: null,
  });

  const onePhoto = mapVehicleCategoryPreview({
    id: "r-single",
    name: "Single photo",
    photoUrl: "https://media.example/cover.jpg",
    photoUrls: ["https://media.example/cover.jpg"],
  });
  assert.deepEqual(onePhoto.photos, ["https://media.example/cover.jpg"]);
  assert.deepEqual(getPhotoGalleryState(onePhoto.photos.length), {
    hasPhotos: true,
    hasNavigation: false,
    currentIndex: 0,
    counter: null,
  });

  const gallery = mapVehicleCategoryPreview({
    id: "r2",
    name: "Touring SUV",
    photoUrls: [" https://media.example/front.jpg ", "https://media.example/interior.jpg", "https://media.example/front.jpg"],
  });
  assert.deepEqual(gallery.photos, ["https://media.example/front.jpg", "https://media.example/interior.jpg"]);
  assert.deepEqual(getPhotoGalleryState(gallery.photos.length, 1), {
    hasPhotos: true,
    hasNavigation: true,
    currentIndex: 1,
    counter: "2 / 2",
  });

  const galleryComponent = fs.readFileSync(path.join(ROOT, "components/shared/PhotoGallery.tsx"), "utf8");
  const categoryPreview = fs.readFileSync(path.join(ROOT, "components/site/blocks/rental/VehicleCategoryPreview.tsx"), "utf8");
  assert.match(categoryPreview, /<PhotoGallery/);
  assert.match(galleryComponent, /if \(!galleryState\.hasPhotos\) return null/);
  assert.match(galleryComponent, /galleryState\.hasNavigation \?/);
  assert.match(galleryComponent, /aria-current=\{selected \? "true" : undefined\}/);
  assert.match(galleryComponent, /loading=\{index === 0 \? "eager" : "lazy"\}/);
});

test("website rental booking passes photo and no-photo categories to the shared preview", async () => {
  const { mapVehicleCategoryPreview } = await import("../business-profile-rental-booking.mjs");
  const websiteRenderer = fs.readFileSync(path.join(ROOT, "components/site/blocks/BlockRenderer.tsx"), "utf8");
  const bookingForm = fs.readFileSync(path.join(ROOT, "components/site/blocks/rental/BookingFormBlock.tsx"), "utf8");
  const publicRentalReader = fs.readFileSync(path.join(ROOT, "lib/actions/rental-public.ts"), "utf8");
  const websiteConfigPage = fs.readFileSync(path.join(ROOT, "app/site/[slug]/[[...page]]/page.tsx"), "utf8");
  const profileOfferings = fs.readFileSync(path.join(ROOT, "lib/business-profile-offerings.ts"), "utf8");

  assert.match(websiteRenderer, /rentalConfig=\{rentalConfig\}/);
  assert.match(websiteRenderer, /previewLabels=\{previewLabels\}/);
  assert.match(publicRentalReader, /photoUrls:\s*buildRentalCategoryPhotoUrls\(row\)/);
  assert.match(publicRentalReader, /photo_urls/);
  assert.match(websiteConfigPage, /listPublicRentalCategories\(orgId, bizId\)/);
  assert.match(profileOfferings, /photoUrls:\s*buildRentalCategoryPhotoUrls\(row\)/);
  assert.match(bookingForm, /category=\{selectedCategory\}/);

  const withPhoto = mapVehicleCategoryPreview({ id: "website-car", name: "City car", photoUrls: ["https://media.example/car.jpg"] });
  const withoutPhoto = mapVehicleCategoryPreview({ id: "website-car-no-photo", name: "City car" });
  assert.deepEqual(withPhoto.photos, ["https://media.example/car.jpg"]);
  assert.deepEqual(withoutPhoto.photos, []);
  assert.match(bookingForm, /showCategoryPreview/);
});

test("rental booking form and preview messages exist and interpolate in EN and FR", () => {
  const { createTranslator } = require("next-intl");
  const formKeys = [
    "heading", "subheading", "dateRangeError", "quoteUnavailable", "systemConfigurationError", "submitFailure",
    "backToBusiness", "confirmedTitle", "requestTitle", "confirmedDescription", "requestDescription",
    "bookingReference", "viewBooking", "leaveEmpty", "stepVehicle", "selectVehicle", "pickupLocation",
    "returnLocation", "mainDepot", "pickupDate", "pickupTime", "returnDate", "returnTime", "stepDriver",
    "fullName", "namePlaceholder", "email", "emailPlaceholder", "phone", "phonePlaceholder", "licenseNumber",
    "licensePlaceholder", "issuingCountry", "countryPlaceholder", "dateOfBirth", "stepSummary", "duration",
    "day", "days", "rollingDays", "calendarDays", "dailyRate", "rentalTotal", "deposit", "depositDescription",
    "calculatingQuote", "terms", "processing", "secureCheckout", "submitRequest", "perDay",
  ];
  const errorCodes = [
    "invalid_submission", "rate_limited", "terms_required", "invalid_customer_name", "invalid_customer_email",
    "business_not_found", "invalid_dates", "insufficient_notice", "license_required", "dob_required",
    "dob_invalid", "dob_in_future", "under_age", "category_not_found", "fully_booked", "vehicle_conflict",
    "duration_too_short", "duration_too_long", "unexpected_error",
  ];
  const rootKeys = [
    "backToProfile", "loading", "loadingError", "unavailableTitle", "unavailableDisabled", "unavailableSettings",
    "unavailableCategories", "contactPrompt", "call", "whatsapp", "whatsappMessage", "rentalTerms",
    "depositPolicy", "cancellationPolicy",
  ];
  const previewKeys = [
    "heading", "dailyRate", "deposit", "specs", "seats", "transmission", "automatic", "manual", "doors",
    "luggage", "airConditioning", "yes", "no", "galleryLabel", "photoLabel", "previousPhoto", "nextPhoto",
  ];

  for (const locale of ["en", "fr"]) {
    const rental = require(path.join(ROOT, "messages", `${locale}.json`)).RentalBooking;
    for (const key of rootKeys) assert.ok(rental[key], `${locale} RentalBooking.${key}`);
    for (const key of formKeys) assert.ok(rental.form[key], `${locale} RentalBooking.form.${key}`);
    for (const code of errorCodes) assert.ok(rental.form.actionErrors[code], `${locale} RentalBooking.form.actionErrors.${code}`);
    for (const key of ["invalidDates", "rateLimited", "categoryNotFound"]) assert.ok(rental.form.quoteErrors[key], `${locale} RentalBooking.form.quoteErrors.${key}`);
    for (const key of previewKeys) assert.ok(rental.vehiclePreview[key], `${locale} RentalBooking.vehiclePreview.${key}`);

    const t = createTranslator({ locale, messages: rental, namespace: "form" });
    const dateLabel = t("dateOfBirth", { age: 25 });
    const terms = t("terms", { minAge: 25 });
    assert.match(dateLabel, /25/);
    assert.doesNotMatch(dateLabel, /\{age\}/);
    assert.match(terms, /25/);
    assert.doesNotMatch(terms, /\{minAge\}/);
    assert.match(terms, /deposit|dépôt/i);
  }
});

test("query failures hide only the affected offering type", async () => {
  currentAdmin = mockAdmin({
    vehicle_categories: [{ id: "r1", business_id: "biz-1", name: "Rental", is_active: true, daily_rate: 20, currency: "USD" }],
  }, { products: { message: "temporary product query failure" } });
  const groups = await getBusinessProfileOfferings(defaultOptions);
  assert.deepEqual(groups.map((group) => group.type), ["rentals"]);
});
