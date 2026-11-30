/**
 * lib/ai/registry/__tests__/generic-reads.test.cjs
 *
 * Commit 16a: the four generic, registry-driven read tools (list_records,
 * count_records, sum_records, get_record) replacing "one hand-written
 * read tool per business type" going forward. Existing hand-written
 * tools, existing tests, and the confirm flow are untouched.
 *
 * Covers:
 *   A. Pure validation: unknown entity, bad filter key/value, sum without
 *      a sumField, wrong role, capability gating.
 *   B. Fake-DB integration: row cap enforced regardless of requested
 *      limit, count_records returns the TRUE count above the cap,
 *      cross-tenant isolation, sum_records truncation flag.
 *   C. column-policy.ts: the two new reviewed money exceptions exist, and
 *      every 16a entity's safeColumns clears the denylist.
 *   D. Capability gating per business type: car rental, restaurant, and
 *      an unknown business type each see the right generic-read entities;
 *      the 4 tool definitions are always offered regardless of capabilities.
 *   E. One end-to-end dispatcher test through executeOrganizerTool.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../../..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

const originalResolveFilename = Module._resolveFilename;
require.extensions[".ts"] = function compileTs(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request === "server-only") return SERVER_ONLY_STUB;
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const adminModule = require("@/lib/supabase-admin");

// ── Fake DB: an in-memory row store per table, filtered the same way the
//    real Postgrest query builder would (.eq/.gte/.lte/.limit/.maybeSingle),
//    so count_records' count and sum_records' sum are computed over the
//    FULL filtered set, never just a capped page. ──────────────────────────

let TABLES = {};

class FakeQueryBuilder {
  constructor(table) {
    this.table = table;
    this.filters = [];
    this.limitN = null;
    this.countOpt = null;
  }
  select(_cols, opt) {
    this.countOpt = opt || null;
    return this;
  }
  eq(col, val) {
    this.filters.push({ type: "eq", col, val });
    return this;
  }
  gte(col, val) {
    this.filters.push({ type: "gte", col, val });
    return this;
  }
  lte(col, val) {
    this.filters.push({ type: "lte", col, val });
    return this;
  }
  limit(n) {
    this.limitN = n;
    return this;
  }
  _filtered() {
    const rows = TABLES[this.table] || [];
    return rows.filter((r) =>
      this.filters.every((f) => {
        if (f.type === "eq") return String(r[f.col]) === String(f.val);
        if (f.type === "gte") return r[f.col] >= f.val;
        if (f.type === "lte") return r[f.col] <= f.val;
        return true;
      })
    );
  }
  async maybeSingle() {
    const filtered = this._filtered();
    return { data: filtered[0] || null, error: null };
  }
  then(resolve, reject) {
    const filtered = this._filtered();
    if (this.countOpt && this.countOpt.count === "exact" && this.countOpt.head) {
      return Promise.resolve({ count: filtered.length, error: null }).then(resolve, reject);
    }
    const limited = this.limitN != null ? filtered.slice(0, this.limitN) : filtered;
    return Promise.resolve({ data: limited, error: null }).then(resolve, reject);
  }
}

function resetTables() {
  TABLES = {
    vehicles: [],
    rental_bookings: [],
    menu_items: [],
    orders: [],
    reservations: [],
  };
  adminModule.createSupabaseAdmin = () => ({ from: (table) => new FakeQueryBuilder(table) });
}

const originalCreateSupabaseAdmin = adminModule.createSupabaseAdmin;
test.after(() => {
  adminModule.createSupabaseAdmin = originalCreateSupabaseAdmin;
});

const {
  GENERIC_READ_ENTITIES,
  listRecords,
  countRecords,
  sumRecords,
  getRecord,
  GenericReadError,
  SUM_ROW_CEILING,
} = require("@/lib/ai/registry/generic-reads.ts");
const { isEntityAvailable } = require("@/lib/ai/registry/capability-gate.ts");
const {
  REVIEWED_COLUMN_EXCEPTIONS,
  findDenylistedColumns,
} = require("@/lib/ai/registry/column-policy.ts");
const { ENTITY_REGISTRY } = require("@/lib/ai/registry/index.ts");

const TENANT_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const TENANT_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

function ctxFor(role, tenantId = TENANT_A) {
  return { tenantId, userId: "user-1", role };
}

const RENTAL_CAPS = {
  capabilities: [],
  offerings: [],
  businessTypes: ["Car Rental"],
  hasMenu: false,
  hasProducts: false,
  hasServices: false,
  hasRentals: true,
  hasBookingsOrReservations: false,
  hasWebsite: false,
};

const RESTAURANT_CAPS = {
  capabilities: [],
  offerings: [],
  businessTypes: ["Full-Service Restaurant"],
  hasMenu: true,
  hasProducts: false,
  hasServices: false,
  hasRentals: false,
  hasBookingsOrReservations: true,
  hasWebsite: true,
};

const UNKNOWN_CAPS = {
  capabilities: [],
  offerings: [],
  businessTypes: [],
  hasMenu: false,
  hasProducts: false,
  hasServices: false,
  hasRentals: false,
  hasBookingsOrReservations: false,
  hasWebsite: false,
};

// ── A. Pure validation ───────────────────────────────────────────────────

test("unknown entity is rejected before any query", async () => {
  resetTables();
  await assert.rejects(
    () => listRecords(ctxFor("owner"), RENTAL_CAPS, { entity: "not_a_real_entity" }),
    GenericReadError
  );
});

test("a filter key outside the entity's allowedFilterColumns is rejected", async () => {
  resetTables();
  await assert.rejects(
    () => listRecords(ctxFor("owner"), RENTAL_CAPS, { entity: "vehicles_read", filters: { license_plate: "ABC123" } }),
    GenericReadError
  );
});

test("a filter value outside the entity's allowedFilterValues is rejected", async () => {
  resetTables();
  await assert.rejects(
    () => listRecords(ctxFor("owner"), RENTAL_CAPS, { entity: "vehicles_read", filters: { status: "deleted_forever" } }),
    GenericReadError
  );
});

test("sum_records on an entity with no sumField refuses outright", async () => {
  resetTables();
  await assert.rejects(
    () => sumRecords(ctxFor("owner"), RENTAL_CAPS, { entity: "vehicles_read" }),
    GenericReadError
  );
  await assert.rejects(
    () => sumRecords(ctxFor("owner"), RESTAURANT_CAPS, { entity: "menu_items_read" }),
    GenericReadError
  );
});

test("wrong role is refused for money entities (orders_read, rental_bookings_read)", async () => {
  resetTables();
  await assert.rejects(
    () => listRecords(ctxFor("viewer"), RENTAL_CAPS, { entity: "rental_bookings_read" }),
    GenericReadError
  );
  await assert.rejects(
    () => listRecords(ctxFor("editor"), RESTAURANT_CAPS, { entity: "orders_read" }),
    GenericReadError
  );
});

test("non-money entities (vehicles_read, menu_items_read, reservations_read) allow every role (ENTITY_ROLES_ALL)", async () => {
  resetTables();
  const result = await listRecords(ctxFor("viewer"), RENTAL_CAPS, { entity: "vehicles_read" });
  assert.equal(result.entity, "vehicles_read");
});

test("manager/admin/owner are allowed for orders_read/rental_bookings_read", async () => {
  resetTables();
  for (const role of ["manager", "admin", "owner"]) {
    await assert.doesNotReject(() => listRecords(ctxFor(role), RENTAL_CAPS, { entity: "rental_bookings_read" }));
    await assert.doesNotReject(() => listRecords(ctxFor(role), RESTAURANT_CAPS, { entity: "orders_read" }));
  }
});

test("capability gating: vehicles_read is refused for a business without hasRentals", async () => {
  resetTables();
  await assert.rejects(
    () => listRecords(ctxFor("owner"), RESTAURANT_CAPS, { entity: "vehicles_read" }),
    GenericReadError
  );
});

// ── B. Fake-DB integration ───────────────────────────────────────────────

test("row cap is enforced regardless of the requested limit", async () => {
  resetTables();
  for (let i = 0; i < 80; i++) {
    TABLES.vehicles.push({ id: `v${i}`, organizer_id: TENANT_A, status: "available", make: "X", model: "Y", year: 2024, fuel_type: "gasoline", current_mileage: 0, is_active: true });
  }
  const result = await listRecords(ctxFor("owner"), RENTAL_CAPS, { entity: "vehicles_read", limit: 1000 });
  assert.equal(result.rowCap, 50);
  assert.equal(result.rows.length, 50, "must never exceed the entity's own rowCap, even when a larger limit is requested");
});

test("count_records returns the TRUE count even when more rows exist than the row cap", async () => {
  resetTables();
  for (let i = 0; i < 73; i++) {
    TABLES.vehicles.push({ id: `v${i}`, organizer_id: TENANT_A, status: "available" });
  }
  const result = await countRecords(ctxFor("owner"), RENTAL_CAPS, { entity: "vehicles_read" });
  assert.equal(result.count, 73, "count must reflect every matching row, not the 50-row list cap");
});

test("cross-tenant read is impossible: tenant A's query never returns tenant B's rows", async () => {
  resetTables();
  TABLES.vehicles.push({ id: "vA", organizer_id: TENANT_A, status: "available" });
  TABLES.vehicles.push({ id: "vB", organizer_id: TENANT_B, status: "available" });

  const resultA = await listRecords(ctxFor("owner", TENANT_A), RENTAL_CAPS, { entity: "vehicles_read" });
  assert.deepEqual(resultA.rows.map((r) => r.id), ["vA"]);

  const resultB = await listRecords(ctxFor("owner", TENANT_B), RENTAL_CAPS, { entity: "vehicles_read" });
  assert.deepEqual(resultB.rows.map((r) => r.id), ["vB"]);

  const countA = await countRecords(ctxFor("owner", TENANT_A), RENTAL_CAPS, { entity: "vehicles_read" });
  assert.equal(countA.count, 1, "tenant A's count must never include tenant B's row");
});

test("sum_records: no truncation when under the 10,000-row ceiling", async () => {
  resetTables();
  for (let i = 0; i < 5; i++) {
    TABLES.rental_bookings.push({ id: `b${i}`, organizer_id: TENANT_A, status: "completed", payment_status: "paid", rental_amount: 100 });
  }
  const result = await sumRecords(ctxFor("owner"), RENTAL_CAPS, { entity: "rental_bookings_read" });
  assert.equal(result.sum, 500);
  assert.equal(result.rowsSummed, 5);
  assert.equal(result.truncated, false);
});

test("sum_records: truncated:true and a partial sum when the row count exceeds the 10,000-row ceiling", async () => {
  resetTables();
  assert.equal(SUM_ROW_CEILING, 10000);
  for (let i = 0; i < SUM_ROW_CEILING + 1; i++) {
    TABLES.rental_bookings.push({ id: `b${i}`, organizer_id: TENANT_A, status: "completed", payment_status: "paid", rental_amount: 1 });
  }
  const result = await sumRecords(ctxFor("owner"), RENTAL_CAPS, { entity: "rental_bookings_read" });
  assert.equal(result.truncated, true);
  assert.equal(result.rowsSummed, SUM_ROW_CEILING);
  assert.equal(result.sum, SUM_ROW_CEILING, "sum must reflect exactly the counted (pre-ceiling) rows, nothing silently extra");
});

test("get_record: scoped by tenant, returns null (not another tenant's row) for a cross-tenant id", async () => {
  resetTables();
  TABLES.menu_items.push({ id: "m1", organizer_id: TENANT_B, name: "Burger", description: "", price: 5, is_active: true, is_sold_out: false, dietary_tags: [] });

  const result = await getRecord(ctxFor("owner", TENANT_A), RESTAURANT_CAPS, { entity: "menu_items_read", id: "m1" });
  assert.equal(result.row, null, "a row belonging to a different tenant must never be returned");
});

test("get_record: id is required", async () => {
  resetTables();
  await assert.rejects(
    () => getRecord(ctxFor("owner"), RESTAURANT_CAPS, { entity: "menu_items_read" }),
    GenericReadError
  );
});

// ── C. column-policy.ts ──────────────────────────────────────────────────

test("column-policy: the two new reviewed money exceptions exist for orders.total_amount and rental_bookings.rental_amount", () => {
  assert.ok(REVIEWED_COLUMN_EXCEPTIONS.has("orders.total_amount"));
  assert.ok(REVIEWED_COLUMN_EXCEPTIONS.has("rental_bookings.rental_amount"));
});

test("column-policy: every 16a ENTITY_REGISTRY entry's safeColumns clears the denylist", () => {
  const entities16a = ["vehicles_read", "rental_bookings_read", "orders_read", "reservations_read", "searchMenu"];
  const offenders = [];
  for (const entity of ENTITY_REGISTRY) {
    if (!entities16a.includes(entity.toolName)) continue;
    const hits = findDenylistedColumns(entity.table, entity.safeColumns);
    for (const column of hits) offenders.push(`${entity.toolName} exposes denylisted column '${column}'`);
  }
  assert.deepEqual(offenders, []);
});

// ── D. Capability gating per business type ──────────────────────────────

test("car rental: sees vehicles_read and rental_bookings_read, never menu_items_read or reservations_read", () => {
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.vehicles_read, RENTAL_CAPS), true);
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.rental_bookings_read, RENTAL_CAPS), true);
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.menu_items_read, RENTAL_CAPS), false);
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.reservations_read, RENTAL_CAPS), false);
  // orders_read has no capability gate -- universally available, including to a car rental.
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.orders_read, RENTAL_CAPS), true);
});

test("restaurant: sees menu_items_read and reservations_read, never vehicles_read or rental_bookings_read", () => {
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.menu_items_read, RESTAURANT_CAPS), true);
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.reservations_read, RESTAURANT_CAPS), true);
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.vehicles_read, RESTAURANT_CAPS), false);
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.rental_bookings_read, RESTAURANT_CAPS), false);
});

test("unknown business type: only the capability-less entity (orders_read) is available", () => {
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.orders_read, UNKNOWN_CAPS), true);
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.vehicles_read, UNKNOWN_CAPS), false);
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.menu_items_read, UNKNOWN_CAPS), false);
  assert.equal(isEntityAvailable(GENERIC_READ_ENTITIES.reservations_read, UNKNOWN_CAPS), false);
});

test("the 4 generic tool definitions are offered regardless of capabilities (car rental, restaurant, and unknown business type alike)", () => {
  const { getToolsForCapabilities } = require("@/lib/ai/organizer-tools");
  for (const caps of [RENTAL_CAPS, RESTAURANT_CAPS, UNKNOWN_CAPS]) {
    const names = getToolsForCapabilities(caps).map((t) => t.name);
    assert.ok(names.includes("list_records"), "list_records must always be offered");
    assert.ok(names.includes("count_records"), "count_records must always be offered");
    assert.ok(names.includes("sum_records"), "sum_records must always be offered");
    assert.ok(names.includes("get_record"), "get_record must always be offered");
  }
});

// ── E. End-to-end dispatcher test ────────────────────────────────────────

test("executeOrganizerTool dispatches count_records through to the real generic-reads executor", async () => {
  resetTables();
  TABLES.vehicles.push({ id: "v1", organizer_id: TENANT_A, status: "available" });
  TABLES.vehicles.push({ id: "v2", organizer_id: TENANT_A, status: "rented" });

  const { executeOrganizerTool } = require("@/lib/ai/organizer-tools");
  const ctx = { ...ctxFor("owner"), capabilities: RENTAL_CAPS };
  const result = await executeOrganizerTool(
    "count_records",
    { entity: "vehicles_read", filters: { status: "available" } },
    ctx
  );
  assert.equal(result.count, 1);
});
