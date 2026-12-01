const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadWithRealAuthModules(state) {
  const accessFile = path.join(ROOT, "lib", "event-access.ts");
  const eventAuthFile = path.join(ROOT, "lib", "event-auth.ts");
  const entityAuthFile = path.join(ROOT, "lib", "entity-auth.ts");
  const seatsRouteFile = path.join(ROOT, "app", "api", "seats", "route.ts");

  const mockAdmin = {
    from(table) {
      const filters = [];
      const builder = {
        select() {
          return builder;
        },
        eq(col, val) {
          filters.push({ col, val });
          return builder;
        },
        order() {
          return builder;
        },
        async maybeSingle() {
          const by = (col) => filters.find((f) => f.col === col)?.val;
          if (table === "events") {
            const ev = state.events.find((e) => e.id === by("id")) ?? null;
            return { data: ev, error: null };
          }
          if (table === "organizers") {
            const org = (state.organizers ?? []).find((o) => o.id === by("id")) ?? null;
            return { data: org, error: null };
          }
          if (table === "entity_members") {
            const m =
              (state.entityMembers ?? []).find(
                (r) =>
                  r.organizer_id === by("organizer_id") &&
                  r.user_id === by("user_id") &&
                  (by("status") === undefined || r.status === by("status"))
              ) ?? null;
            return { data: m, error: null };
          }
          if (table === "event_team_members") {
            const m =
              (state.eventTeamMembers ?? []).find(
                (r) =>
                  r.event_id === by("event_id") &&
                  r.user_id === by("user_id") &&
                  r.status === by("status")
              ) ?? null;
            return { data: m, error: null };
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
      return builder;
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

  for (const f of [accessFile, eventAuthFile, entityAuthFile, seatsRouteFile]) {
    delete require.cache[f];
  }

  try {
    return {
      eventAccess: require(accessFile),
      seatsRoute: require(seatsRouteFile),
    };
  } finally {
    require.extensions[".ts"] = origExt;
    Module._resolveFilename = origResolve;
    Module._load = origLoad;
  }
}

test("checkEventReadAccess enforces real event_team_members and entity_members roles", async () => {
  const draftEvent = {
    id: "evt-1",
    organizer_id: "org-1",
    user_id: "owner-1",
    status: "draft",
    visibility: "public",
    kind: "public",
    deleted_at: null,
  };

  const baseState = {
    events: [draftEvent],
    organizers: [{ id: "org-1", user_id: "org-owner-1" }],
    entityMembers: [
      { organizer_id: "org-1", user_id: "ent-owner", role: "owner" },
      { organizer_id: "org-1", user_id: "ent-admin", role: "admin" },
      { organizer_id: "org-1", user_id: "ent-manager", role: "manager" },
      { organizer_id: "org-1", user_id: "ent-editor", role: "editor" },
      { organizer_id: "org-1", user_id: "ent-finance", role: "finance" },
      { organizer_id: "org-1", user_id: "ent-viewer", role: "viewer" },
    ],
    eventTeamMembers: [
      { event_id: "evt-1", user_id: "tm-manager", role: "event_manager", status: "active" },
      { event_id: "evt-1", user_id: "tm-scanner", role: "ticket_scanner", status: "active" },
      { event_id: "evt-1", user_id: "tm-inactive", role: "event_manager", status: "pending" },
    ],
  };

  for (const uid of [
    "tm-manager",
    "ent-owner",
    "ent-admin",
    "ent-manager",
    "ent-editor",
    "ent-finance",
    "ent-viewer",
  ]) {
    const { eventAccess } = loadWithRealAuthModules({ ...baseState, user: { id: uid } });
    const decision = await eventAccess.checkEventReadAccess(draftEvent);
    assert.deepEqual(decision, { allowed: true, isPublic: false }, `expected ${uid} to be allowed`);
  }

  for (const uid of ["tm-scanner", "tm-inactive", "stranger"]) {
    const { eventAccess } = loadWithRealAuthModules({ ...baseState, user: { id: uid } });
    const decision = await eventAccess.checkEventReadAccess(draftEvent);
    assert.deepEqual(decision, { allowed: false, isPublic: false }, `expected ${uid} to be denied`);
  }
});

test("GET /api/seats returns only allow-listed fields for layout, ticket_types, and seats", async () => {
  const { seatsRoute } = loadWithRealAuthModules({
    events: [
      {
        id: "evt-pub",
        organizer_id: "org-1",
        user_id: "owner-1",
        status: "approved",
        visibility: "public",
        kind: "public",
        deleted_at: null,
      },
    ],
    layout: {
      id: "lay-1",
      name: "Main Hall",
      sections: [{ name: "VIP", color: "#f97316", ticket_type_id: "t-1", secret: "no" }],
      venue_objects: [{ id: "obj-1", type: "stage", name: "Stage", x: 0, y: 0, width: 100, height: 50, internal_tag: "no" }],
      canvas_width: 1200,
      canvas_height: 800,
      is_published: true,
      version: 2,
      internal_notes: "must-strip",
    },
    tickets: [
      {
        id: "t-1",
        event_id: "evt-pub",
        name: "General",
        price: 25,
        quantity: 100,
        stripe_price_id: "price_secret",
        sold_count: 12,
      },
    ],
    seats: [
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
        status: "available",
        reserved_until: null,
        price_override: null,
        ticket_type_id: "t-1",
        assigned_invitation_id: null,
        x: 10,
        y: 20,
        width: 26,
        height: 26,
        rotation: 0,
        object_type: "seat",
        buyer_email: "buyer@example.com",
        reserved_by: "user-99",
      },
    ],
    user: null,
    isAdmin: false,
  });

  const res = await seatsRoute.GET({ nextUrl: new URL("http://localhost/api/seats?event_id=evt-pub") });
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.deepEqual(Object.keys(body.layout).sort(), [
    "canvas_height",
    "canvas_width",
    "id",
    "is_published",
    "name",
    "sections",
    "venue_objects",
    "version",
  ]);
  assert.deepEqual(Object.keys(body.ticket_types[0]).sort(), ["event_id", "id", "name", "price", "quantity"]);
  assert.deepEqual(Object.keys(body.seats[0]).sort(), [
    "effective_price",
    "height",
    "id",
    "is_accessible",
    "is_held_for_guest",
    "is_vip",
    "object_type",
    "price_override",
    "reserved_until",
    "rotation",
    "row_label",
    "seat_number",
    "section",
    "status",
    "status_raw",
    "table_capacity",
    "table_name",
    "table_number",
    "ticket_type_id",
    "width",
    "x",
    "y",
  ]);
});
