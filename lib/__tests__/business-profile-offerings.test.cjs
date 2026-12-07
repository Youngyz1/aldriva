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
    vehicle_categories: [{ id: "r1", business_id: "biz-1", name: "Compact", is_active: true, daily_rate: 80, currency: "USD" }],
    services: [{ id: "s1", organizer_id: "org-1", title: "Consultation", slug: "consultation", is_active: true, price: 100 }],
    service_categories: [],
    menu_sections: [{ id: "sec1", name: "Dinner", organizer_id: "org-1", is_active: true, position: 1 }],
    menu_items: [
      { id: "m1", organizer_id: "org-1", section_id: "sec1", name: "Soup", is_active: true, is_sold_out: true, price: 12 },
      { id: "m2", organizer_id: "org-1", section_id: "sec1", name: "Draft dish", is_active: false, price: 10 },
    ],
  });
  const groups = await getBusinessProfileOfferings({ ...defaultOptions, organizerId: "org-1" });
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
  const groups = await getBusinessProfileOfferings({ ...defaultOptions, organizerId: "org-1", contactActions: [] });
  const item = (type) => groups.find((group) => group.type === type).items[0];
  assert.equal(item("services").priceKind, "amount");
  assert.match(item("services").priceText, /NGN|₦/);
  assert.equal(item("menu").priceKind, "amount");
  assert.equal(item("rentals").priceIsFrom, true);
  assert.match(item("rentals").priceText, /USD|\$/);
  assert.equal(item("services").action.href, "/site/shop/services/repair");
  assert.equal(item("menu").action.href, "/site/shop/menu");
  assert.equal(item("rentals").action.href, "/site/shop/book?category=r1");

  currentAdmin = mockAdmin({
    tenant_websites: [{ id: "web-1", tenant_id: "org-1", slug: "shop", status: "published", metadata: {} }],
    website_pages: [{ website_id: "web-1", slug: "services", status: "published" }],
    services: [{ id: "s1", title: "Repair", slug: "repair", organizer_id: "org-1", is_active: true, price: 5000 }],
  });
  const withoutCurrency = await getBusinessProfileOfferings({ ...defaultOptions, organizerId: "org-1" });
  assert.equal(withoutCurrency[0].items[0].priceKind, "contact");
});

test("website details, fallback enquiries, and call fallback map to existing actions", async () => {
  const { buildBusinessProfileOfferingAction, resolveBusinessProfileOfferingPrice } = await import("../business-profile-offerings-rules.mjs");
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
  assert.deepEqual(buildBusinessProfileOfferingAction({ type: "rentals", item: { id: "class1" }, website }), {
    kind: "rental", href: "/site/site/book?category=class1",
  });
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "services", item: { slug: "cut" }, contactActions: [{ kind: "whatsapp", href: "https://wa.me/123" }, { kind: "call", href: "tel:+123" }], enquiryMessage: "Interested in Cut",
  }), { kind: "whatsapp", href: "https://wa.me/123?text=Interested+in+Cut" });
  assert.deepEqual(buildBusinessProfileOfferingAction({
    type: "menu", item: { id: "item1" }, contactActions: [{ kind: "call", href: "tel:+123" }],
  }), { kind: "call", href: "tel:+123" });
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

test("query failures hide only the affected offering type", async () => {
  currentAdmin = mockAdmin({
    vehicle_categories: [{ id: "r1", business_id: "biz-1", name: "Rental", is_active: true, daily_rate: 20, currency: "USD" }],
  }, { products: { message: "temporary product query failure" } });
  const groups = await getBusinessProfileOfferings(defaultOptions);
  assert.deepEqual(groups.map((group) => group.type), ["rentals"]);
});
