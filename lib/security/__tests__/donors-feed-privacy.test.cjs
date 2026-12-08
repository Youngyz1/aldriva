/** Public donation feed ordering, paging, and anonymous identity regression tests. */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";

const ROOT = path.resolve(__dirname, "../../..");
const originalResolveFilename = Module._resolveFilename;
const originalLoad = Module._load;
const rangeCalls = [];
const tables = {
  fundraisers: [
    { id: "f1", currency: "USD" },
  ],
  donations: [
    { id: "d1", donor_name: "Alice", amount: 20, currency: "USD", created_at: "2026-01-01", user_id: "user-alice", fundraiser_id: "f1", status: "succeeded" },
    { id: "d2", donor_name: "Guest", amount: 15, currency: "usd", created_at: "2026-01-02", user_id: null, fundraiser_id: "f1", status: "completed" },
    { id: "d3", donor_name: " Anonymous ", amount: 80, currency: "USD", created_at: "2026-01-03", user_id: "user-anonymous", fundraiser_id: "f1", status: "succeeded" },
    { id: "d4", donor_name: "Foreign gift", amount: 1000, currency: "EUR", created_at: "2026-01-04", user_id: null, fundraiser_id: "f1", status: "succeeded" },
    { id: "d5", donor_name: "Bea", amount: 50, currency: "USD", created_at: "2026-01-05", user_id: "user-bea", fundraiser_id: "f1", status: "succeeded" },
    { id: "d6", donor_name: "Cal", amount: 50, currency: "USD", created_at: "2026-01-05", user_id: "user-cal", fundraiser_id: "f1", status: "succeeded" },
  ],
  public_profiles: [
    { id: "user-alice", display_name: "Alice A", avatar_url: "https://example.test/alice.png" },
    { id: "user-anonymous", display_name: "Private Name", avatar_url: "https://example.test/private.png" },
    { id: "user-bea", display_name: "Bea B", avatar_url: null },
    { id: "user-cal", display_name: "Cal C", avatar_url: null },
  ],
};

function makeQuery(table) {
  const rows = tables[table] ?? [];
  const filters = [];
  const orderBys = [];
  let range = null;
  const query = {
    select() { return query; },
    eq(field, value) { filters.push([field, value, "eq"]); return query; },
    ilike(field, value) { filters.push([field, value, "ilike"]); return query; },
    in(field, values) { filters.push([field, values, "in"]); return query; },
    order(field, options) { orderBys.push([field, options]); return query; },
    range(from, to) { range = [from, to]; rangeCalls.push(range); return query; },
    maybeSingle() {
      const data = rows.find((row) => filters.every(([field, value, operator]) =>
        operator === "in" ? value.includes(row[field]) : operator === "ilike"
          ? String(row[field] ?? "").toLowerCase() === String(value).toLowerCase()
          : row[field] === value
      )) ?? null;
      return Promise.resolve({ data, error: null });
    },
    then(resolve) {
      let data = rows.filter((row) => filters.every(([field, value, operator]) =>
        operator === "in" ? value.includes(row[field]) : operator === "ilike"
          ? String(row[field] ?? "").toLowerCase() === String(value).toLowerCase()
          : row[field] === value
      ));
      data = [...data].sort((left, right) => {
        for (const [field, options] of orderBys) {
          const a = left[field];
          const b = right[field];
          if (a === b) continue;
          const comparison = a == null ? -1 : b == null ? 1 : a < b ? -1 : 1;
          return options.ascending ? comparison : -comparison;
        }
        return 0;
      });
      if (range) data = data.slice(range[0], range[1] + 1);
      return Promise.resolve({ data, error: null }).then(resolve);
    },
  };
  return query;
}

class NextResponseShim extends Response {
  static json(body, init) {
    return Response.json(body, init);
  }
}

require.extensions[".ts"] = function compileTs(module, filename) {
  const source = require("node:fs").readFileSync(filename, "utf8");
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

Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(
      this,
      path.join(ROOT, request.slice(2)),
      parent,
      isMain,
      options
    );
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

Module._load = function loadMocks(request, parent, isMain) {
  if (request === "next/server") return { NextResponse: NextResponseShim };
  if (request === "@/lib/supabase-admin") {
    return { createSupabaseAdmin: () => ({ from: (table) => makeQuery(table) }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const route = require("@/app/api/fundraisers/[id]/donors/route");

function requestFor({ sort, offset = 0, limit } = {}) {
  const params = new URLSearchParams({ offset: String(offset) });
  if (sort) params.set("sort", sort);
  if (limit !== undefined) params.set("limit", String(limit));
  const url = `http://localhost/api/fundraisers/f1/donors?${params}`;
  const request = new Request(url);
  request.nextUrl = new URL(url);
  return request;
}

async function get(options) {
  return route.GET(requestFor(options), { params: Promise.resolve({ id: "f1" }) });
}

test("public feed omits every profile field for anonymous donations", async () => {
  const response = await get({});
  const body = await response.json();
  const anonymous = body.donations.find((donation) => donation.id === "d3");

  assert.equal(response.status, 200);
  assert.equal(anonymous.donor_name, "Anonymous");
  assert.deepEqual(Object.keys(anonymous).sort(), [
    "amount", "created_at", "currency", "donor_name", "id",
  ]);
  const serialized = JSON.stringify(body);
  assert.ok(!serialized.includes("Private Name"));
  assert.ok(!serialized.includes("private.png"));
  assert.ok(!serialized.includes("user-anonymous"));
  assert.ok(!serialized.includes('"user_id"'));
});

test("named donors retain their public profile join", async () => {
  const body = await (await get({})).json();
  const alice = body.donations.find((donation) => donation.id === "d1");
  const guest = body.donations.find((donation) => donation.id === "d2");
  assert.equal(alice.profile?.display_name, "Alice A");
  assert.equal(guest.profile, null);
});

test("newest sort is stable and paginates without overlap", async () => {
  const first = await (await get({ limit: 2 })).json();
  const second = await (await get({ limit: 2, offset: 2 })).json();
  assert.deepEqual(first.donations.map((donation) => donation.id), ["d5", "d6"]);
  assert.deepEqual(second.donations.map((donation) => donation.id), ["d3", "d2"]);
  assert.equal(first.hasMore, true);
  assert.equal(second.hasMore, true);
});

test("largest sort ranks only fundraiser-currency gifts and breaks ties by id", async () => {
  const body = await (await get({ sort: "largest" })).json();
  assert.deepEqual(
    body.donations.map((donation) => donation.id),
    ["d3", "d5", "d6", "d1", "d2"]
  );
  assert.ok(body.donations.every((donation) => donation.currency.toUpperCase() === "USD"));
});

test("page size is capped and invalid sorts are rejected", async () => {
  const response = await get({ limit: 999 });
  await response.json();
  assert.equal(rangeCalls.at(-1)[1], 30);

  const invalid = await get({ sort: "amount DESC" });
  assert.equal(invalid.status, 400);
});
