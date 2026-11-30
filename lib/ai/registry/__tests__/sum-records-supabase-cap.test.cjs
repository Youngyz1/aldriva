/**
 * lib/ai/registry/__tests__/sum-records-supabase-cap.test.cjs
 *
 * Commit 16d: supabase/config.toml sets `max_rows = 1000` -- PostgREST
 * itself silently caps ANY single response at this many rows, regardless
 * of any larger `.limit()` the query requests above it. sum_records's
 * own `.limit(SUM_ROW_CEILING + 1)` (10,001) could therefore never
 * actually see more than 1000 rows back, no matter how many truly match
 * in the database -- meaning the old `rows.length > SUM_ROW_CEILING`
 * check alone could NEVER fire for a real Supabase response, silently
 * under-reporting the true sum for any entity with more than 1000
 * matching rows and reporting truncated:false (wrong).
 *
 * This file's fake query builder specifically simulates that real
 * Supabase behavior -- its `.then()` caps the returned rows at 1000
 * regardless of how large a `.limit()` was requested or how many rows
 * truly exist in the seeded table -- unlike generic-reads.test.cjs's own
 * fake builder (which has no such cap and is used for the SUM_ROW_CEILING
 * boundary tests instead).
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

const SUPABASE_REAL_MAX_ROWS = 1000;
let TABLE_ROWS = [];

/** Simulates PostgREST's own max_rows=1000 cap -- a response is capped at
 * 1000 rows regardless of any `.limit()` the query itself requests, and
 * regardless of how many rows truly exist in the seeded table. */
class RealisticSupabaseQueryBuilder {
  constructor(table) {
    this.table = table;
    this.limitN = null;
  }
  select() { return this; }
  eq() { return this; }
  gte() { return this; }
  lte() { return this; }
  limit(n) { this.limitN = n; return this; }
  then(resolve, reject) {
    const requested = this.limitN != null ? Math.min(this.limitN, TABLE_ROWS.length) : TABLE_ROWS.length;
    const serverCapped = Math.min(requested, SUPABASE_REAL_MAX_ROWS);
    return Promise.resolve({ data: TABLE_ROWS.slice(0, serverCapped), error: null }).then(resolve, reject);
  }
}

function resetTable(rowCount) {
  TABLE_ROWS = Array.from({ length: rowCount }, (_, i) => ({
    id: `b${i}`,
    organizer_id: "77777777-7777-7777-7777-777777777777",
    status: "completed",
    payment_status: "paid",
    rental_amount: 1,
  }));
  adminModule.createSupabaseAdmin = () => ({ from: () => new RealisticSupabaseQueryBuilder() });
}

const originalCreateSupabaseAdmin = adminModule.createSupabaseAdmin;
test.after(() => {
  adminModule.createSupabaseAdmin = originalCreateSupabaseAdmin;
});

const { sumRecords, SUPABASE_EFFECTIVE_ROW_CAP } = require("@/lib/ai/registry/generic-reads.ts");

const TENANT_ID = "77777777-7777-7777-7777-777777777777";
const CTX = { tenantId: TENANT_ID, userId: "user-1", role: "owner" };
const CAPS = {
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

test("SUPABASE_EFFECTIVE_ROW_CAP matches supabase/config.toml's max_rows", () => {
  const configToml = fs.readFileSync(path.join(ROOT, "supabase", "config.toml"), "utf8");
  assert.match(configToml, /max_rows\s*=\s*1000/, "supabase/config.toml must still say max_rows = 1000");
  assert.equal(SUPABASE_EFFECTIVE_ROW_CAP, 1000);
});

test("sum_records: well under the Supabase cap (999 rows) is not truncated, sum is exact", async () => {
  resetTable(999);
  const result = await sumRecords(CTX, CAPS, { entity: "rental_bookings_read" });
  assert.equal(result.rowsSummed, 999);
  assert.equal(result.sum, 999);
  assert.equal(result.truncated, false);
});

test("sum_records: EXACTLY at the Supabase cap (1000 rows, real total is also 1000) is flagged truncated -- ambiguous, so flagged conservatively even though it happens to be the true total", async () => {
  resetTable(1000);
  const result = await sumRecords(CTX, CAPS, { entity: "rental_bookings_read" });
  assert.equal(result.rowsSummed, 1000);
  assert.equal(result.truncated, true, "reaching the cap must always be flagged, even when it happens to equal the true total");
});

test("sum_records: MORE rows than the Supabase cap (1500 real rows) -- old bug reproduction, now correctly flagged truncated with the correct partial sum", async () => {
  resetTable(1500);
  const result = await sumRecords(CTX, CAPS, { entity: "rental_bookings_read" });
  // The fake Supabase layer only ever returns 1000 rows, exactly like the
  // real PostgREST max_rows cap would -- sum_records has NO way to see the
  // other 500 rows from a single request, so it must flag this truncated
  // rather than silently reporting 1000 as if it were the true total of 1500.
  assert.equal(result.rowsSummed, SUPABASE_EFFECTIVE_ROW_CAP);
  assert.equal(result.sum, SUPABASE_EFFECTIVE_ROW_CAP);
  assert.equal(result.truncated, true, "a response capped by Supabase's own max_rows must always be flagged truncated, regardless of SUM_ROW_CEILING");
});
