const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadSeatsRouteWithMocks(state) {
  const routeFile = path.join(ROOT, "app", "api", "seats", "route.ts");
  const accessFile = path.join(ROOT, "lib", "event-access.ts");

  const mockAdmin = {
    from(table) {
      let eventFilterId = null;
      return {
        select() {
          return this;
        },
        eq(col, val) {
          if (table === "events" && col === "id") eventFilterId = val;
          return this;
        },
        order() {
          return this;
        },
        async maybeSingle() {
          if (table === "events") {
            const ev = state.events.find((e) => e.id === eventFilterId) ?? null;
            return { data: ev, error: null };
          }
          if (table === "venue_layouts") {
            return { data: state.layout ?? null, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve) {
          if (table === "tickets") {
            resolve({ data: state.tickets ?? [], error: null });
          } else if (table === "seats") {
            resolve({ data: state.seats ?? [], error: null });
          } else {
            resolve({ data: [], error: null });
          }
        },
      };
    },
  };

  const mocks = {
    "next/server": {
      NextResponse: {
        json(body, init = {}) {
          const headers = new Map(Object.entries(init.headers ?? {}));
          return {
            status: init.status ?? 200,
            headers: { get: (k) => headers.get(k) ?? null },
            async json() {
              return body;
            },
          };
        },
      },
    },
    [path.join(ROOT, "lib", "supabase-admin.ts")]: {
      createSupabaseAdmin: () => mockAdmin,
    },
    [path.join(ROOT, "lib", "auth.ts")]: {
      getCurrentUser: async () => state.user ?? null,
      isAdmin: async () => Boolean(state.isAdmin),
    },
    [path.join(ROOT, "lib", "event-auth.ts")]: {
      EVENT_TEAM_ROLES_MANAGE: ["event_manager"],
      hasEventOrOrganizerAccess: async () => Boolean(state.hasTeamAccess),
    },
    [path.join(ROOT, "lib", "entity-auth.ts")]: {
      ENTITY_ROLES_ALL: ["owner", "admin", "manager", "editor", "finance", "viewer"],
    },
    [path.join(ROOT, "lib", "seating-server.ts")]: {
      reserveSeatsAtomic: async () => ({ success: false, error: "stub" }),
    },
  };

  const origExt = require.extensions[".ts"];
  const origResolve = Module._resolveFilename;
  const origLoad = Module._load;

  require.extensions[".ts"] = function compileTs(mod, filename) {
    const source = fs.readFileSync(filename, "utf8");
    const output = ts.transpileModule(source, {
      compilerOptions: {
        esModuleInterop: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
      fileName: filename,
    }).outputText;
    mod._compile(output, filename);
  };

  Module._resolveFilename = function (request, parent, isMain, options) {
    if (request === "server-only") return SERVER_ONLY_STUB;
    if (request.startsWith("@/")) {
      return origResolve.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
    }
    return origResolve.call(this, request, parent, isMain, options);
  };

  Module._load = function (request, parent, isMain) {
    if (request === "next/server") return mocks["next/server"];
    const resolved = Module._resolveFilename(request, parent, isMain);
    if (mocks[resolved]) return mocks[resolved];
    return origLoad.call(this, request, parent, isMain);
  };

  delete require.cache[routeFile];
  delete require.cache[accessFile];

  try {
    return require(routeFile);
  } finally {
    require.extensions[".ts"] = origExt;
    Module._resolveFilename = origResolve;
    Module._load = origLoad;
  }
}

function makeRequest(eventId) {
  const url = new URL(`http://localhost/api/seats${eventId ? `?event_id=${eventId}` : ""}`);
  return { nextUrl: url };
}

const sampleLayout = {
  id: "lay-1",
  name: "Main Hall",
  sections: [{ name: "VIP", color: "#f97316", ticket_type_id: "t-1", guestEmail: "leak@example.com" }],
  venue_objects: [{ id: "obj-1", type: "stage", name: "Stage", x: 0, y: 0, width: 100, height: 50, buyerName: "Leak" }],
  canvas_width: 1200,
  canvas_height: 800,
  is_published: true,
  version: 1,
};

const sampleTickets = [{ id: "t-1", event_id: "evt-pub", name: "General", price: 25, quantity: 100 }];

const sampleSeats = [
  {
    id: "s-1",
    section: "VIP",
    row_label: "A",
    seat_number: 1,
    table_number: null,
    table_name: null,
    table_capacity: null,
    is_vip: true,
    is_accessible: false,
    status: "reserved",
    reserved_until: null,
    price_override: null,
    ticket_type_id: "t-1",
    assigned_invitation_id: "inv-secret-uuid",
    x: 10,
    y: 20,
    width: 26,
    height: 26,
    rotation: 0,
    object_type: "seat",
  },
];

test("GET /api/seats allows anonymous access to approved public events and strips sensitive fields", async () => {
  const { GET } = loadSeatsRouteWithMocks({
    events: [
      { id: "evt-pub", status: "approved", visibility: "public", kind: "public", deleted_at: null, user_id: "owner-1" },
    ],
    layout: sampleLayout,
    tickets: sampleTickets,
    seats: sampleSeats,
    user: null,
    isAdmin: false,
    hasTeamAccess: false,
  });

  const res = await GET(makeRequest("evt-pub"));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "no-store");

  const body = await res.json();
  assert.equal(body.seats.length, 1);
  assert.equal("assigned_invitation_id" in body.seats[0], false, "must not expose assigned_invitation_id");
  assert.equal(body.seats[0].is_held_for_guest, true);
  assert.equal(body.seats[0].status, "reserved");
  assert.equal("guestEmail" in body.layout.sections[0], false, "must strip unexpected keys from sections");
  assert.equal("buyerName" in body.layout.venue_objects[0], false, "must strip unexpected keys from venue_objects");
});

test("GET /api/seats denies anonymous and unrelated users on draft, private, invitation, deleted, and missing events identically", async () => {
  const events = [
    { id: "evt-draft", status: "draft", visibility: "public", kind: "public", deleted_at: null, user_id: "owner-1" },
    { id: "evt-priv", status: "approved", visibility: "private", kind: "public", deleted_at: null, user_id: "owner-1" },
    { id: "evt-inv", status: "approved", visibility: "private", kind: "invitation", deleted_at: null, user_id: "owner-1" },
    { id: "evt-del", status: "approved", visibility: "public", kind: "public", deleted_at: "2026-10-01T00:00:00Z", user_id: "owner-1" },
  ];

  const { GET: anonGet } = loadSeatsRouteWithMocks({
    events,
    layout: sampleLayout,
    tickets: sampleTickets,
    seats: sampleSeats,
    user: null,
    isAdmin: false,
    hasTeamAccess: false,
  });

  const expectedBody = { error: "Not found" };
  for (const id of ["evt-draft", "evt-priv", "evt-inv", "evt-del", "evt-missing"]) {
    const res = await anonGet(makeRequest(id));
    assert.equal(res.status, 404);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), expectedBody);
  }

  const { GET: otherUserGet } = loadSeatsRouteWithMocks({
    events,
    layout: sampleLayout,
    tickets: sampleTickets,
    seats: sampleSeats,
    user: { id: "unrelated-user" },
    isAdmin: false,
    hasTeamAccess: false,
  });
  const resOther = await otherUserGet(makeRequest("evt-draft"));
  assert.equal(resOther.status, 404);
  assert.deepEqual(await resOther.json(), expectedBody);
});

test("GET /api/seats allows owner, active admin, and active team member on draft/private events with no-store", async () => {
  const events = [
    { id: "evt-draft", status: "draft", visibility: "public", kind: "public", deleted_at: null, user_id: "owner-1" },
  ];

  for (const actor of [
    { user: { id: "owner-1" }, isAdmin: false, hasTeamAccess: false },
    { user: { id: "admin-1" }, isAdmin: true, hasTeamAccess: false },
    { user: { id: "team-1" }, isAdmin: false, hasTeamAccess: true },
  ]) {
    const { GET } = loadSeatsRouteWithMocks({
      events,
      layout: sampleLayout,
      tickets: sampleTickets,
      seats: sampleSeats,
      ...actor,
    });
    const res = await GET(makeRequest("evt-draft"));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  }
});
