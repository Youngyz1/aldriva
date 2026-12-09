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
  if (request === "@/lib/actions/rental-public") return {
    listPublicRentalVehicles: async (organizerId, businessId) => {
      const { mapPublicRentalVehicle } = require("../rental-public-vehicles.mjs");
      const categories = (currentAdmin.tables.vehicle_categories || []).filter((category) =>
        category.business_id === businessId && category.is_active === true,
      );
      const categoryById = new Map(categories.map((category) => [category.id, {
        id: category.id,
        businessId,
        name: category.name,
        photoUrl: category.photo_url || null,
        dailyRate: Number(category.daily_rate) || 0,
        depositAmount: Number(category.deposit_amount) || 0,
        currency: category.currency || "USD",
        specs: category.specs || {},
      }]));
      return (currentAdmin.tables.vehicles || [])
        .filter((vehicle) => vehicle.business_id === businessId && vehicle.organizer_id === organizerId && vehicle.is_active === true && ["available", "rented"].includes(vehicle.status))
        .flatMap((vehicle) => {
          const category = categoryById.get(vehicle.category_id);
          const mapped = mapPublicRentalVehicle(vehicle, category);
          return mapped ? [mapped] : [];
        })
        .slice(0, 48);
    },
  };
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
    tables,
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
    vehicles: [{ id: "v1", organizer_id: "org-1", business_id: "biz-1", category_id: "r1", make: "Honda", model: "Civic", year: 2022, color: "Blue", photo_url: null, is_active: true, status: "available" }],
    services: [{ id: "s1", organizer_id: "org-1", title: "Consultation", slug: "consultation", is_active: true, price: 100 }],
    service_categories: [],
    menu_sections: [{ id: "sec1", name: "Dinner", organizer_id: "org-1", is_active: true, position: 1 }],
    menu_items: [
      { id: "m1", organizer_id: "org-1", section_id: "sec1", name: "Soup", is_active: true, is_sold_out: true, price: 12 },
      { id: "m2", organizer_id: "org-1", section_id: "sec1", name: "Draft dish", is_active: false, price: 10 },
    ],
  });
  const groups = await getBusinessProfileOfferings({
    ...defaultOptions,
    businessSlug: "business-one",
    organizerId: "org-1",
    businessLocation: { address: "4 Marina St", city: "Lagos", state: "Lagos", country: "NG" },
  });
  const byType = Object.fromEntries(groups.map((group) => [group.type, group.items]));
  assert.deepEqual(byType.products.map((item) => item.title), ["Live", "Sold out"]);
  assert.deepEqual(byType.services.map((item) => item.title), ["Consultation"]);
  assert.deepEqual(byType.menu.map((item) => item.title), ["Soup"]);
  assert.equal(byType.menu[0].availability, "soldOut", "sold-out menu items remain visible");
  assert.deepEqual(byType.rentals.map((item) => item.title), ["2022 Honda Civic"]);
  assert.equal(byType.rentals[0].categoryName, "Compact");
  assert.equal(byType.rentals[0].imageUrl, null);
  assert.equal(byType.rentals[0].location, "Lagos");
  assert.equal(byType.rentals[0].action.href, "/businesses/business-one/rent?vehicle=v1");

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
  for (const call of currentAdmin.calls) assert.ok(call.selectValue && call.selectValue !== "*", `${call.table} must use an explicit select list`);
});

test("catalog results use 24 item pages while rental results keep their existing 48 item cap", async () => {
  const productRows = Array.from({ length: 16 }, (_, index) => ({
    id: `p${index}`, business_id: "biz-1", name: `Product ${index}`, slug: `product-${index}`, status: "active", images: [],
  }));
  const rentalRows = Array.from({ length: 60 }, (_, index) => ({
    id: `r${index}`, business_id: "biz-1", name: `Rental ${index}`, is_active: true, daily_rate: 40, currency: "USD",
  }));
  const vehicles = rentalRows.map((category, index) => ({ id: `v${index}`, organizer_id: "org-1", business_id: "biz-1", category_id: category.id, make: "Maker", model: `Model ${index}`, year: 2020, status: "available", is_active: true }));
  currentAdmin = mockAdmin({ products: productRows, vehicle_categories: rentalRows, vehicles });
  const groups = await getBusinessProfileOfferings({ ...defaultOptions, organizerId: "org-1" });
  assert.equal(groups.find((group) => group.type === "products").items.length, 16);
  assert.equal(groups.find((group) => group.type === "rentals").items.length, 48);
  assert.ok(currentAdmin.calls.filter((call) => call.table === "products").every((call) => call.limitValue === null));
  assert.equal(groups[0].items[0].action.href, "/en/products/product-0");
  assert.equal(groups[0].items[0].priceKind, "hidden", "product prices do not trigger or display Stripe lookups");
});

test("service and menu results are paged after loading active rows", async () => {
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
  assert.equal(groups.find((group) => group.type === "services").items.length, 15);
  assert.equal(groups.find((group) => group.type === "menu").items.length, 15);
  assert.ok(currentAdmin.calls.filter((call) => ["services", "menu_items"].includes(call.table)).every((call) => call.limitValue === null));
});

test("catalog normalization handles case, accents, and whitespace with the shared normalizer", async () => {
  const rules = await import("../catalog-search-rules.mjs");
  assert.equal(rules.matchesCatalogSearch("  CAFE   CREME ", ["Crème  Café au lait"]), true);
  assert.equal(rules.catalogValuesEqual("  New   York ", "new york"), true);
  assert.equal(rules.catalogValuesEqual("CÔTE d'Ivoire", "cote d'ivoire"), true);
  assert.deepEqual(rules.uniqueCatalogValues(["Café", "Cafe", " CAFE "]), ["Café"]);
});

test("catalog sections use isolated prefixes and preserve rental and sibling filters", async () => {
  const rules = await import("../catalog-search-rules.mjs");
  const params = {
    q: "rental query", city: "Abuja", category: "Cars", page: "2", start: "2027-01-01", end: "2027-01-03",
    svc_q: "repair", svc_city: "Lagos", svc_page: "2", prd_q: "cloth", prd_category: "Apparel", menu_q: "rice", menu_category: "Dinner",
  };
  assert.deepEqual(rules.parseCatalogSectionParams(params, "services"), {
    q: "repair", city: "Lagos", category: "", page: 2,
  });
  assert.deepEqual(rules.parseCatalogSectionParams(params, "products"), {
    q: "cloth", city: "", category: "Apparel", page: 1,
  });
  const serialized = rules.serializeCatalogSearchParams(params, "services", {
    q: "plumbing", city: "Yaba", page: 2,
  }, { pathname: "/businesses/example", anchor: "services" });
  const url = new URL(serialized, "https://example.test");
  assert.equal(url.hash, "#services");
  assert.equal(url.searchParams.get("svc_q"), "plumbing");
  assert.equal(url.searchParams.get("svc_page"), "2");
  assert.equal(url.searchParams.get("prd_q"), "cloth");
  assert.equal(url.searchParams.get("menu_category"), "Dinner");
  assert.equal(url.searchParams.get("q"), "rental query");
  assert.equal(url.searchParams.get("city"), "Abuja");
  assert.equal(url.searchParams.get("page"), "2");
  assert.equal(url.searchParams.get("_catalog_section"), "services");
});

test("malformed catalog params are ignored safely and oversized pages clamp to two", async () => {
  const rules = await import("../catalog-search-rules.mjs");
  assert.doesNotThrow(() => rules.parseCatalogSectionParams(null, "services"));
  assert.deepEqual(rules.parseCatalogSectionParams({
    svc_q: "q".repeat(81), svc_city: ["Lagos"], svc_page: "999999", start: "2027-01-01", end: "2027-01-02",
  }, "services"), { q: "", city: "", category: "", page: 2 });
  assert.deepEqual(rules.parseCatalogSectionParams({ prd_q: "coat", prd_page: "2oops", prd_category: "dresses" }, "products"), {
    q: "coat", city: "", category: "dresses", page: 1,
  });
});

test("catalog filters run before the 48 item cap and show the matching count", async () => {
  const productRows = [
    ...Array.from({ length: 60 }, (_, index) => ({
      id: `other-${index}`, business_id: "biz-1", name: `Other ${index}`, description: "cotton", category: "Other", status: "active", images: [],
    })),
    ...Array.from({ length: 50 }, (_, index) => ({
      id: `match-${index}`, business_id: "biz-1", name: `Café crème ${index}`, description: "Soft knit", category: "Warm Wear", status: "active", images: [],
    })),
  ];
  currentAdmin = mockAdmin({ products: productRows });
  const groups = await getBusinessProfileOfferings({
    ...defaultOptions,
    searchParams: { prd_q: "CAFE creme", prd_category: " warm   wear ", prd_page: "2" },
    catalogPath: "/businesses/example",
  });
  const group = groups.find((item) => item.type === "products");
  assert.equal(group.filters.totalCount, 50);
  assert.equal(group.filters.page, 2);
  assert.equal(group.items.length, 24);
  assert.equal(group.items[0].title, "Café crème 24");
  assert.match(group.filters.previousHref, /#products$/);
  assert.equal(group.filters.nextHref, null);
  assert.equal(currentAdmin.calls.find((call) => call.table === "products").limitValue, null);
});

test("service city filtering includes a resolved active main branch city and ignores dates", async () => {
  currentAdmin = mockAdmin({
    services: [
      { id: "s1", organizer_id: "org-1", title: "Repair", summary: "Phone repair", category_id: "c1", city: null, region: "Oyo", is_active: true },
      { id: "s2", organizer_id: "org-1", title: "Tutoring", summary: "Math lessons", category_id: null, city: "Ibadan", is_active: true },
    ],
    service_categories: [{ id: "c1", organizer_id: "org-1", name: "Electronics", slug: "electronics", is_active: true }],
    business_branches: [{ business_id: "biz-1", address: "1 Private St", city: "Lagos", state: "Lagos", country: "NG", is_main: true, status: "active" }],
  });
  const groups = await getBusinessProfileOfferings({
    ...defaultOptions,
    organizerId: "org-1",
    searchParams: { svc_city: "  lagos ", svc_q: "electrOnics", start: "2027-01-01", end: "2027-01-02" },
    catalogPath: "/businesses/example",
  });
  const group = groups.find((item) => item.type === "services");
  assert.deepEqual(group.items.map((item) => item.title), ["Repair"]);
  assert.deepEqual(group.filters.cities, ["Lagos", "Ibadan"]);
  assert.equal(group.items[0].location, "Lagos");
  assert.doesNotMatch(JSON.stringify(group.items), /Private St|location_label|latitude|longitude/);
});

test("catalog output excludes private product fields and filter code avoids inventory data", async () => {
  const loaderSource = fs.readFileSync(path.join(ROOT, "lib/business-profile-offerings.ts"), "utf8");
  currentAdmin = mockAdmin({ products: [{
    id: "p1", business_id: "biz-1", name: "Public item", description: "Public description", category: "Home",
    status: "active", images: [], sku: "PRIVATE-SKU", supplier: "Private supplier", cost: 20, margin: 30, internal_notes: "Private note",
  }] });
  const groups = await getBusinessProfileOfferings({ ...defaultOptions });
  const publicItems = JSON.stringify(groups.find((group) => group.type === "products").items);
  for (const privateValue of ["PRIVATE-SKU", "Private supplier", "Private note", "cost", "margin", "stock_quantity"]) {
    assert.doesNotMatch(publicItems, new RegExp(privateValue));
  }
  const filterCode = loaderSource.slice(loaderSource.indexOf("function makeCatalogGroup"), loaderSource.indexOf("async function getProducts"));
  assert.doesNotMatch(filterCode, /stock_quantity|supplier|internal_notes|\bsku\b|\bcost\b|\bmargin\b/i);
});

test("business profile filters are native, accessible, localized, and pass data only", () => {
  const sectionPath = path.join(ROOT, "components/businesses/BusinessProfileOfferingsSection.tsx");
  const pagePath = path.join(ROOT, "components/businesses/BusinessProfilePage.tsx");
  const sectionSource = fs.readFileSync(sectionPath, "utf8");
  const pageSource = fs.readFileSync(pagePath, "utf8");
  assert.match(sectionSource, /<form method="get" action=\{group\.filters\.action\}/);
  assert.match(sectionSource, /aria-live="polite" aria-atomic="true"/);
  assert.match(sectionSource, /min-h-11/);
  assert.match(sectionSource, /href=\{group\.filters\.resetHref\}/);
  assert.match(sectionSource, /href=\{group\.filters\.previousHref\}/);
  assert.match(sectionSource, /href=\{group\.filters\.nextHref\}/);
  assert.match(sectionSource, /<noscript>/);
  assert.match(pageSource, /resultCount:\s*t\.raw\("offerings\.resultCount"\)/);
  assert.match(pageSource, /pageOf:\s*t\.raw\("offerings\.pageOf"\)/);
  assert.doesNotMatch(pageSource, /streetAddress|business\.address/);
  assert.match(pageSource, /addressLocality:\s*businessCity/);

  const sourceFile = ts.createSourceFile("BusinessProfilePage.tsx", pageSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let functionPropFound = false;
  const visit = (node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(sourceFile) === "BusinessProfileOfferingsSection") {
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute)) continue;
        const name = attribute.name.getText(sourceFile);
        const expression = attribute.initializer && ts.isJsxExpression(attribute.initializer) ? attribute.initializer.expression : null;
        if (/^on[A-Z]/.test(name) || (expression && (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)))) functionPropFound = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  assert.equal(functionPropFound, false, "the offerings client section receives plain data and strings only");

  const offeringKeys = ["searchLabel", "serviceSearchLabel", "cityFilter", "allCities", "applyFilters", "resetFilters", "changeFilters", "noResults", "resultCount", "pageOf", "previousPage", "nextPage"];
  for (const locale of ["en", "fr"]) {
    const offerings = require(path.join(ROOT, "messages", `${locale}.json`)).BusinessProfile.offerings;
    for (const key of offeringKeys) assert.equal(typeof offerings[key], "string", `${locale} BusinessProfile.offerings.${key}`);
  }

  const loaderSource = fs.readFileSync(path.join(ROOT, "lib/business-profile-offerings.ts"), "utf8");
  const serviceCode = loaderSource.slice(loaderSource.indexOf("async function getServices"), loaderSource.indexOf("async function getMenuItems"));
  assert.doesNotMatch(serviceCode, /\b(start|end|pickup_date|return_date)\b/i, "service catalog filtering has no date filter");
});

test("site currency controls service and menu prices; an explicit rental currency enables from pricing", async () => {
  currentAdmin = mockAdmin({
    tenant_websites: [{ id: "web-1", tenant_id: "org-1", slug: "shop", status: "published", metadata: { storefront: { currency: "NGN" } } }],
    website_pages: [{ website_id: "web-1", slug: "services", status: "published" }, { website_id: "web-1", slug: "menu", status: "published" }, { website_id: "web-1", slug: "book", status: "published" }],
    services: [{ id: "s1", title: "Repair", slug: "repair", organizer_id: "org-1", is_active: true, price: 5000, category_id: null }],
    menu_sections: [{ id: "sec1", name: "Main", organizer_id: "org-1", is_active: true }],
    menu_items: [{ id: "m1", organizer_id: "org-1", section_id: "sec1", name: "Rice", is_active: true, price: 1500 }],
    vehicle_categories: [{ id: "r1", business_id: "biz-1", name: "Sedan", is_active: true, daily_rate: 200, currency: "USD" }],
    vehicles: [{ id: "v1", organizer_id: "org-1", business_id: "biz-1", category_id: "r1", make: "Toyota", model: "Corolla", year: 2022, is_active: true, status: "available" }],
  });
  const groups = await getBusinessProfileOfferings({ ...defaultOptions, businessSlug: "business-one", organizerId: "org-1", contactActions: [] });
  const item = (type) => groups.find((group) => group.type === type).items[0];
  assert.equal(item("services").priceKind, "amount");
  assert.match(item("services").priceText, /NGN|₦/);
  assert.equal(item("menu").priceKind, "amount");
  assert.equal(item("rentals").priceIsFrom, true);
  assert.match(item("rentals").priceText, /USD|\$/);
  assert.equal(item("services").action.href, "/site/shop/services/repair");
  assert.equal(item("menu").action.href, "/en/site/shop/menu?item=m1");
  assert.equal(item("rentals").action.href, "/businesses/business-one/rent?vehicle=v1");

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
    kind: "menu", href: "/en/site/site/menu?item=item1",
  });
  assert.deepEqual(buildBusinessProfileOfferingAction({ type: "menu", item: { id: "item/1" }, locale: "fr", website }), {
    kind: "menu", href: "/fr/site/site/menu?item=item%2F1",
  });
  assert.deepEqual(buildBusinessProfileOfferingAction({ type: "rentals", item: { id: "class1" }, businessSlug: "my-business", locale: "fr", website }), {
    kind: "rental", href: "/fr/businesses/my-business/rent?vehicle=class1",
  });
  assert.deepEqual(buildBusinessProfileOfferingAction({ type: "rentals", item: { id: "class1" }, website }), {
    kind: "rental", href: "/site/site/book?vehicle=class1",
  });
  assert.equal(buildBusinessProfileHref("en", "my business"), "/businesses/my%20business");
  assert.equal(buildBusinessRentalBookingHref("fr", "my-business", "vehicle/1"), "/fr/businesses/my-business/rent?vehicle=vehicle%2F1");
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "services", item: { slug: "cut" }, contactActions: [{ kind: "whatsapp", href: "https://wa.me/123" }, { kind: "call", href: "tel:+123" }], enquiryMessage: "Interested in Cut",
  }), { kind: "whatsapp", href: "https://wa.me/123?text=Interested+in+Cut" });
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "menu", item: { id: "item1" }, contactActions: [{ kind: "call", href: "tel:+123" }],
  }), { kind: "call", href: "tel:+123" });
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "menu", item: { id: "item1" }, contactActions: [{ kind: "whatsapp", href: "https://wa.me/123" }], enquiryMessage: "Interested in Soup",
  }), { kind: "whatsapp", href: "https://wa.me/123?text=Interested+in+Soup" });
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "rentals", item: { id: "r1" }, businessSlug: "rental-company", locale: "en",
  }), { kind: "rental", href: "/businesses/rental-company/rent?vehicle=r1" });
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

test("exact car booking mapping, chooser, availability and legacy category path", async () => {
  const {
    formatRentalVehicleTitle,
    buildRentalVehiclePhotoUrls,
    filterRentalVehicleChooser,
    getInitialRentalVehicleId,
    isBookablePublicRentalVehicle,
    isExactRentalVehicleAvailable,
    mapPublicRentalVehicle,
    resolvePublicRentalBookingSelection,
  } = await import("../rental-public-vehicles.mjs");
  const rows = [
    { id: "v1", business_id: "biz-1", organizer_id: "org-1", category_id: "c1", make: "Toyota", model: "Corolla", year: 2022, color: "Blue", photo_url: "https://media.example/car.jpg", is_active: true, status: "available", license_plate: "PRIVATE", vin: "PRIVATE-VIN", current_mileage: 999 },
    { id: "v2", business_id: "biz-1", organizer_id: "org-1", category_id: "c2", make: "Honda", model: "Civic", year: 2021, is_active: true, status: "available" },
  ];
  const vehicles = rows.map((row) => mapPublicRentalVehicle(row, {
    id: row.category_id, businessId: "biz-1", name: `Category ${row.category_id}`, photoUrl: "https://media.example/category.jpg",
    dailyRate: 90, depositAmount: 200, currency: "USD", specs: { seats: 5 },
  }));
  assert.deepEqual(Object.keys(vehicles[0]), ["id", "categoryId", "make", "model", "year", "color", "photoUrl", "photoUrls", "photoDetails", "location", "categoryName", "dailyRate", "depositAmount", "currency", "specs"]);
  assert.ok(!Object.keys(vehicles[0]).some((key) => /plate|vin|mileage|branch|status|notes/i.test(key)));
  assert.equal(vehicles[0].photoUrl, "https://media.example/car.jpg");
  assert.equal(vehicles[1].photoUrl, "https://media.example/category.jpg", "category cover fills a missing car photo");
  assert.deepEqual(buildRentalVehiclePhotoUrls("car.jpg", ["category.jpg", "car.jpg", "other.jpg"]), ["car.jpg", "category.jpg", "other.jpg"]);
  assert.deepEqual(
    buildRentalVehiclePhotoUrls("car.jpg", ["category-1.jpg", "category-2.jpg", "category-3.jpg", "category-4.jpg", "category-5.jpg", "category-6.jpg", "category-7.jpg", "category-8.jpg", "category-9.jpg"]),
    ["car.jpg", "category-1.jpg", "category-2.jpg", "category-3.jpg", "category-4.jpg", "category-5.jpg", "category-6.jpg", "category-7.jpg"],
    "car photo leads, category photos dedupe and the gallery caps at eight",
  );
  assert.deepEqual(buildRentalVehiclePhotoUrls(null, []), []);
  assert.equal(formatRentalVehicleTitle({ year: 2022, make: "Toyota", model: "Corolla" }), "2022 Toyota Corolla");
  assert.equal(formatRentalVehicleTitle({ year: 2022, make: "Toyota", model: "TOYOTA Corolla" }), "2022 TOYOTA Corolla");
  assert.equal(formatRentalVehicleTitle({ year: 2024, make: "Toyota", model: "Toyota Camry" }), "2024 Toyota Camry");
  assert.equal(getInitialRentalVehicleId("missing", vehicles), "", "invalid selection never falls back to the first car");
  assert.equal(getInitialRentalVehicleId(undefined, vehicles), "");
  assert.deepEqual(filterRentalVehicleChooser(vehicles, "c2").map((vehicle) => vehicle.id), ["v2"], "legacy category links filter the chooser");
  assert.deepEqual(filterRentalVehicleChooser(vehicles, "").map((vehicle) => vehicle.id), ["v1", "v2"]);
  assert.deepEqual(resolvePublicRentalBookingSelection({ vehicleId: "v2", categoryId: "wrong", vehicle: rows[1], businessId: "biz-1", organizerId: "org-1" }), {
    ok: true, vehicleId: "v2", categoryId: "c2",
  }, "server selection derives the category from the exact car");
  assert.equal(isExactRentalVehicleAvailable("v1", new Set(["v1"])), true);
  assert.equal(isExactRentalVehicleAvailable("v1", new Set()), false, "unavailable car remains locked out");
  assert.deepEqual(resolvePublicRentalBookingSelection({ vehicleId: "foreign", vehicle: { ...rows[0], id: "foreign", business_id: "biz-2" }, businessId: "biz-1", organizerId: "org-1" }), { ok: false, error: "vehicle_unavailable" });
  assert.deepEqual(resolvePublicRentalBookingSelection({ vehicleId: "v1", vehicle: { ...rows[0], status: "maintenance" }, businessId: "biz-1", organizerId: "org-1" }), { ok: false, error: "vehicle_unavailable" });
  assert.equal(isBookablePublicRentalVehicle({ ...rows[0], is_active: false }, "biz-1", "org-1"), false);
  assert.deepEqual(resolvePublicRentalBookingSelection({ categoryId: "legacy-category", vehicleId: undefined }), { ok: true, vehicleId: null, categoryId: "legacy-category" });

  const publicActionSource = fs.readFileSync(path.join(ROOT, "lib/actions/rental-public.ts"), "utf8");
  assert.match(publicActionSource, /\.select\("id, business_id, organizer_id, category_id, branch_id, make, model, year, color, photo_url, photo_urls, photo_details, location_label, address_line, city, region, country, latitude, longitude, status, is_active"\)/);
  assert.match(publicActionSource, /\.select\("id, label, city, address, phone"\)/);
  assert.match(publicActionSource, /addressLine1: b\.address/);
  assert.doesNotMatch(publicActionSource, /\.select\("id, label, city, address_line1, phone"\)/);
  assert.doesNotMatch(publicActionSource, /\.select\([^\n]*(license_plate|current_mileage|\bvin\b)/i);
  assert.match(publicActionSource, /\.limit\(48\)/);
  assert.match(publicActionSource, /vehicleId: requestedVehicleId/);
  assert.match(publicActionSource, /categoryId: category\.id/);
});

test("website rental booking passes photo and no-photo categories to the shared preview", async () => {
  const { mapVehicleCategoryPreview } = await import("../business-profile-rental-booking.mjs");
  const websiteRenderer = fs.readFileSync(path.join(ROOT, "components/site/blocks/BlockRenderer.tsx"), "utf8");
  const bookingForm = fs.readFileSync(path.join(ROOT, "components/site/blocks/rental/BookingFormBlock.tsx"), "utf8");
  const bookingPreview = fs.readFileSync(path.join(ROOT, "components/site/blocks/rental/VehicleCategoryPreview.tsx"), "utf8");
  const publicRentalReader = fs.readFileSync(path.join(ROOT, "lib/actions/rental-public.ts"), "utf8");
  const preview = fs.readFileSync(path.join(ROOT, "components/shared/PhotoGallery.tsx"), "utf8");
  const websiteConfigPage = fs.readFileSync(path.join(ROOT, "app/site/[slug]/[[...page]]/page.tsx"), "utf8");
  const profileOfferings = fs.readFileSync(path.join(ROOT, "lib/business-profile-offerings.ts"), "utf8");
  const profileBookingRoute = fs.readFileSync(path.join(ROOT, "components/businesses/BusinessRentalBookingRoute.tsx"), "utf8");

  assert.match(websiteRenderer, /rentalConfig=\{rentalConfig\}/);
  assert.match(websiteRenderer, /previewLabels=\{previewLabels\}/);
  assert.match(publicRentalReader, /photoUrls:\s*buildRentalCategoryPhotoUrls\(row\)/);
  assert.match(publicRentalReader, /photo_urls/);
  assert.match(publicRentalReader, /listPublicRentalVehicles/);
  assert.match(websiteConfigPage, /listPublicRentalCategories\(orgId, bizId\)/);
  assert.match(websiteConfigPage, /listPublicRentalVehicles\(orgId, bizId\)/);
  assert.match(profileOfferings, /photoUrls: vehicle\.photoUrls/);
  assert.match(profileOfferings, /location: vehicle\.location \|\| resolveRentalVehicleLocation\(null, null, options\.businessLocation\)/);
  assert.match(websiteConfigPage, /vehicles:\s*rentalVehiclesWithLocation/);
  assert.match(profileBookingRoute, /vehicles:\s*vehiclesWithLocation/);
  assert.match(bookingForm, /category=\{previewData\}/);
  assert.match(bookingForm, /vehicleId: selectedVehicle\.id/);
  assert.match(bookingForm, /!selectedVehicle/);
  assert.match(bookingForm, /formatRentalVehicleTitle\(vehicle\)/);
  assert.match(bookingForm, /name: formatRentalVehicleTitle\(selectedVehicle\)/);
  assert.match(bookingPreview, /accessibleName=\{preview\.name\}/);
  assert.match(bookingPreview, /<h2[\s\S]*?\{preview\.name\}/);
  assert.match(preview, /alt=\{photo\.alt\?\.trim\(\) \|\| accessibleName\}/);
  assert.ok(bookingForm.includes('copy.fromDailyRate.replace("{price}", formatMoney(category.dailyRate, category.currency'));
  assert.ok(bookingForm.includes('buildRentalVehiclePhotoUrls(selectedVehicle.photoUrls, selectedCategory.photoUrls)'));
  assert.match(bookingForm, /copy\.location/);
  assert.ok(bookingForm.includes('key={selectedVehicle?.id ?? "no-vehicle"}'), "changing selected cars remounts the gallery at slide one");
  assert.match(preview, /useState\(0\)/);

  const withPhoto = mapVehicleCategoryPreview({ id: "website-car", name: "City car", photoUrls: ["https://media.example/car.jpg"] });
  const withoutPhoto = mapVehicleCategoryPreview({ id: "website-car-no-photo", name: "City car" });
  assert.deepEqual(withPhoto.photos, ["https://media.example/car.jpg"]);
  assert.deepEqual(withoutPhoto.photos, []);
  assert.match(bookingForm, /showCategoryPreview/);
});

test("public rental locations fall back from vehicle to branch to business and lookup labels stay safe", async () => {
  const {
    formatRentalLookupVehicleLabel,
    readPublicRentalLocationResult,
    resolveRentalVehicleLocation,
  } = await import("../rental-public-vehicles.mjs");

  const branch = { label: "Airport depot", address: "12 Runway Rd", city: "Ibadan", state: "Oyo", country: "NG" };
  const business = { address: "4 Marina St", city: "Lagos", state: "Lagos", country: "NG" };
  assert.equal(
    resolveRentalVehicleLocation({ location_label: "Private pickup", address_line: "8 Broad St", city: "Abuja" }, branch, business),
    "Abuja",
  );
  const vehicleCity = resolveRentalVehicleLocation({ location_label: "Private pickup", address_line: "8 Broad St", city: "Abuja" }, branch, business);
  assert.ok(!vehicleCity.includes("8 Broad St") && !vehicleCity.includes("Private pickup"));
  assert.equal(resolveRentalVehicleLocation({}, branch, business), "Ibadan");
  assert.equal(resolveRentalVehicleLocation({}, null, business), "Lagos");
  assert.equal(resolveRentalVehicleLocation({ city: " ", region: " Odesa, ", country: "NG" }), "Odesa");
  assert.equal(resolveRentalVehicleLocation({ city: "", state: "", country: "ng" }), "NG");
  assert.equal(resolveRentalVehicleLocation({ country: "NG" }), "NG");
  assert.equal(resolveRentalVehicleLocation({ country: "ng" }), "NG");
  assert.equal(resolveRentalVehicleLocation({ country: "Nigeria" }), "Nigeria");
  assert.equal(resolveRentalVehicleLocation({ city: "Kyiv," }), "Kyiv");
  assert.equal(resolveRentalVehicleLocation({ address_line: "Street ending in a comma," }), null);
  assert.equal(resolveRentalVehicleLocation({ latitude: 6.45, longitude: 3.4 }, branch, business), "Ibadan");
  assert.equal(resolveRentalVehicleLocation({ latitude: 6.45, longitude: 3.4 }, null, null), null);

  const locationErrors = [];
  assert.equal(readPublicRentalLocationResult({
    status: "fulfilled",
    value: { data: null, error: { code: "PGRST116", message: "private database message" } },
  }, "business", (...args) => locationErrors.push(args)), null);
  assert.equal(readPublicRentalLocationResult({ status: "rejected", reason: new Error("private rejection") }, "branch", (...args) => locationErrors.push(args)), null);
  assert.deepEqual(locationErrors, [
    ["Public rental location lookup failed", { source: "business", code: "PGRST116" }],
    ["Public rental location lookup failed", { source: "branch", code: "query_failed" }],
  ]);
  assert.ok(!JSON.stringify(locationErrors).includes("private"), "location errors do not log database or customer data");
  const publicAction = fs.readFileSync(path.join(ROOT, "lib/actions/rental-public.ts"), "utf8");
  assert.match(publicAction, /Promise\.allSettled\(\[\s*branchIds\.length/);
  assert.match(publicAction, /readPublicRentalLocationResult\(branchResult, "branch"\)/);
  assert.match(publicAction, /readPublicRentalLocationResult\(businessResult, "business"\)/);

  assert.equal(
    formatRentalLookupVehicleLabel("2024 Toyota Toyota Camry", { year: 2024, make: "Toyota", model: "Toyota Camry" }),
    "2024 Toyota Camry",
  );
  assert.equal(formatRentalLookupVehicleLabel("2024 Toyota Toyota Camry"), "2024 Toyota Camry");
  assert.equal(formatRentalLookupVehicleLabel(null), null);

  const lookupAction = fs.readFileSync(path.join(ROOT, "lib/actions/rental-bookings.ts"), "utf8");
  const lookupPage = fs.readFileSync(path.join(ROOT, "app/rentals/lookup/[token]/page.tsx"), "utf8");
  assert.match(lookupAction, /vehicle_label:\s*vehicleLabel/);
  assert.match(lookupPage, /booking\.vehicle_label\s*&&/);
  assert.match(lookupPage, /tLookup\("yourCar"\)/);
  assert.doesNotMatch(lookupPage, /Your car|Votre voiture/);
  assert.equal(require(path.join(ROOT, "messages/en.json")).RentalBooking.lookup.yourCar, "Your car");
  assert.equal(require(path.join(ROOT, "messages/fr.json")).RentalBooking.lookup.yourCar, "Votre voiture");

  assert.match(lookupPage, /booking\.pickup_branch_address\s*&&/);
  assert.match(lookupPage, /booking\.return_branch_address\s*&&/);
});

test("public rental location renderers use the safe display string without rebuilding addresses", () => {
  const publicRenderers = [
    "components/businesses/BusinessProfileOfferingsSection.tsx",
    "components/site/blocks/rental/BookingFormBlock.tsx",
    "components/site/blocks/rental/VehicleCategoryPreview.tsx",
    "components/site/blocks/rental/FleetCardsBlock.tsx",
  ];
  for (const relativePath of publicRenderers) {
    const source = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
    assert.doesNotMatch(source, /address_line|location_label|pickup_branch_address/, `${relativePath} does not construct an address string`);
  }
  const businessRoute = fs.readFileSync(path.join(ROOT, "components/businesses/BusinessRentalBookingRoute.tsx"), "utf8");
  const websiteRoute = fs.readFileSync(path.join(ROOT, "app/site/[slug]/[[...page]]/page.tsx"), "utf8");
  assert.match(businessRoute, /resolveRentalVehicleLocation\(null, null, business\)/);
  assert.match(websiteRoute, /resolveRentalVehicleLocation\(null, null, linkedBusiness\)/);
  assert.doesNotMatch(businessRoute, /function formatBusinessLocation/);
  assert.doesNotMatch(websiteRoute, /function formatLinkedBusinessLocation/);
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
    "calculatingQuote", "terms", "processing", "secureCheckout", "submitRequest", "perDay", "chooseCar",
    "chooseVehicle", "categoryFilter", "allCategories", "makeFilter", "allMakes", "noVehicles", "bookedDates",
    "moreVehicles", "fromDailyRate",
  ];
  const errorCodes = [
    "invalid_submission", "rate_limited", "terms_required", "invalid_customer_name", "invalid_customer_email",
    "business_not_found", "invalid_dates", "insufficient_notice", "license_required", "dob_required",
    "dob_invalid", "dob_in_future", "under_age", "category_not_found", "vehicle_unavailable", "fully_booked", "vehicle_conflict",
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
    for (const key of ["invalidDates", "rateLimited", "categoryNotFound", "vehicleUnavailable"]) assert.ok(rental.form.quoteErrors[key], `${locale} RentalBooking.form.quoteErrors.${key}`);
    for (const key of previewKeys) assert.ok(rental.vehiclePreview[key], `${locale} RentalBooking.vehiclePreview.${key}`);

    const t = createTranslator({ locale, messages: rental, namespace: "form" });
    const dateLabel = t("dateOfBirth", { age: 25 });
    const terms = t("terms", { minAge: 25 });
    assert.match(dateLabel, /25/);
    assert.doesNotMatch(dateLabel, /\{age\}/);
    assert.match(terms, /25/);
    assert.doesNotMatch(terms, /\{minAge\}/);
    assert.match(terms, /deposit|dépôt/i);
    const fromDailyRate = t("fromDailyRate", { price: "$100 / day" });
    assert.match(fromDailyRate, /\$100/);
    assert.doesNotMatch(fromDailyRate, /\{price\}|fromDailyRate/);
  }

  const profileRoute = fs.readFileSync(path.join(ROOT, "components/businesses/BusinessRentalBookingRoute.tsx"), "utf8");
  const websiteRenderer = fs.readFileSync(path.join(ROOT, "components/site/blocks/BlockRenderer.tsx"), "utf8");
  assert.ok(profileRoute.includes('t(key, { price: "{price}" })'));
  assert.ok(websiteRenderer.includes('formT("fromDailyRate", { price: "{price}" })'));
});

test("query failures hide only the affected offering type", async () => {
  currentAdmin = mockAdmin({
    vehicle_categories: [{ id: "r1", business_id: "biz-1", name: "Rental", is_active: true, daily_rate: 20, currency: "USD" }],
    vehicles: [{ id: "v1", organizer_id: "org-1", business_id: "biz-1", category_id: "r1", make: "Toyota", model: "Corolla", year: 2020, is_active: true, status: "available" }],
  }, { products: { message: "temporary product query failure" } });
  const groups = await getBusinessProfileOfferings({ ...defaultOptions, organizerId: "org-1" });
  assert.deepEqual(groups.map((group) => group.type), ["rentals"]);
});
