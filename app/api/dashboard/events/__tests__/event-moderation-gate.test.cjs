const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadRoute(relPath, state) {
  const targetFile = path.join(ROOT, relPath);
  const updateCalls = [];

  const mockAdmin = {
    from(table) {
      const filters = [];
      let pendingUpdate = null;
      const builder = {
        select() {
          return builder;
        },
        update(patch) {
          pendingUpdate = patch;
          return builder;
        },
        eq(col, val) {
          filters.push({ op: "eq", col, val });
          return builder;
        },
        neq(col, val) {
          filters.push({ op: "neq", col, val });
          return builder;
        },
        in(col, val) {
          filters.push({ op: "in", col, val });
          return builder;
        },
        async maybeSingle() {
          if (table === "events") {
            const idFilter = filters.find((f) => f.col === "id" && f.op === "eq");
            const ev = state.events.find((e) => e.id === idFilter?.val) ?? null;
            return { data: ev, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve) {
          if (pendingUpdate !== null) {
            updateCalls.push({ table, patch: pendingUpdate, filters: [...filters] });
            resolve({ data: null, error: null });
          } else if (table === "events") {
            const inFilter = filters.find((f) => f.col === "id" && f.op === "in");
            const rows = inFilter
              ? state.events.filter((e) => inFilter.val.includes(e.id))
              : state.events;
            resolve({ data: rows, error: null });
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
          return {
            status: init.status ?? 200,
            async json() {
              return body;
            },
          };
        },
      },
    },
    [path.join(ROOT, "lib", "auth.ts")]: {
      isAdmin: async () => Boolean(state.isAdmin),
    },
    [path.join(ROOT, "lib", "dashboard-api.ts")]: {
      getDashboardApiContext: async () => ({
        ok: true,
        ctx: {
          userId: state.userId ?? "user-1",
          organizerIds: state.organizerIds ?? ["org-1"],
          organizerRoles: state.organizerRoles ?? { "org-1": "owner" },
        },
      }),
    },
    [path.join(ROOT, "lib", "dashboard-context.ts")]: {
      supabaseAdmin: mockAdmin,
    },
    [path.join(ROOT, "lib", "dashboard-data.ts")]: {
      getDashboardEventDetail: async (_u, _orgs, id) =>
        state.events.find((e) => e.id === id) ?? null,
    },
    [path.join(ROOT, "lib", "dashboard-delete.ts")]: {
      deleteEventsWithoutPaymentRecords: async () => ({ blocked: false }),
    },
    [path.join(ROOT, "lib", "dashboard-event-access.ts")]: {
      decideDashboardEventAccess: (ev) =>
        (state.organizerIds ?? ["org-1"]).includes(ev.organizer_id) ? "allowed" : "forbidden",
    },
    [path.join(ROOT, "lib", "entity-auth.ts")]: {
      ENTITY_ROLES_CONTENT_WRITE: ["owner", "admin", "manager", "editor"],
      ENTITY_ROLES_MANAGE: ["owner", "admin", "manager"],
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

  delete require.cache[targetFile];
  try {
    return { mod: require(targetFile), updateCalls };
  } finally {
    require.extensions[".ts"] = origExt;
    Module._resolveFilename = origResolve;
    Module._load = origLoad;
  }
}

function jsonReq(body) {
  return { async json() { return body; } };
}

test("PATCH /api/dashboard/events/[id] blocks non-admin self-approval and strips disallowed fields", async () => {
  const state = {
    isAdmin: false,
    events: [{ id: "ev-1", organizer_id: "org-1", status: "draft", kind: "public" }],
  };
  const { mod, updateCalls } = loadRoute("app/api/dashboard/events/[id]/route.ts", state);

  const resApprove = await mod.PATCH(
    jsonReq({ status: "approved", is_featured: true, user_id: "hacker" }),
    { params: Promise.resolve({ id: "ev-1" }) }
  );
  assert.equal(resApprove.status, 403);
  assert.equal(updateCalls.length, 0);

  const resPending = await mod.PATCH(
    jsonReq({ status: "pending", is_featured: true, organizer_id: "org-other" }),
    { params: Promise.resolve({ id: "ev-1" }) }
  );
  assert.equal(resPending.status, 200);
  assert.equal(updateCalls.length, 1);
  assert.deepEqual(updateCalls[0].patch, { status: "pending" });
});

test("PATCH /api/dashboard/events/[id] blocks non-admin status change on rejected events and allows platform admin approval", async () => {
  const rejectedState = {
    isAdmin: false,
    events: [{ id: "ev-rej", organizer_id: "org-1", status: "rejected", kind: "public" }],
  };
  const { mod: nonAdminMod, updateCalls: nonAdminCalls } = loadRoute(
    "app/api/dashboard/events/[id]/route.ts",
    rejectedState
  );
  const resRej = await nonAdminMod.PATCH(
    jsonReq({ status: "pending" }),
    { params: Promise.resolve({ id: "ev-rej" }) }
  );
  assert.equal(resRej.status, 403);
  assert.equal(nonAdminCalls.length, 0);

  const adminState = {
    isAdmin: true,
    events: [{ id: "ev-pend", organizer_id: "org-1", status: "pending", kind: "public" }],
  };
  const { mod: adminMod, updateCalls: adminCalls } = loadRoute(
    "app/api/dashboard/events/[id]/route.ts",
    adminState
  );
  const resAdmin = await adminMod.PATCH(
    jsonReq({ status: "approved" }),
    { params: Promise.resolve({ id: "ev-pend" }) }
  );
  assert.equal(resAdmin.status, 200);
  assert.deepEqual(adminCalls[0].patch, { status: "approved" });
});

test("POST /api/dashboard/events/bulk non-admin publish only moves draft to pending, skips approved/pending/rejected/invitation, and reports counts", async () => {
  const state = {
    isAdmin: false,
    events: [
      { id: "ev-draft", organizer_id: "org-1", user_id: "user-1", status: "draft", kind: "public" },
      { id: "ev-approved", organizer_id: "org-1", user_id: "user-1", status: "approved", kind: "public" },
      { id: "ev-pending", organizer_id: "org-1", user_id: "user-1", status: "pending", kind: "public" },
      { id: "ev-rejected", organizer_id: "org-1", user_id: "user-1", status: "rejected", kind: "public" },
      { id: "ev-inv", organizer_id: "org-1", user_id: "user-1", status: "draft", kind: "invitation" },
    ],
  };
  const { mod, updateCalls } = loadRoute("app/api/dashboard/events/bulk/route.ts", state);

  const res = await mod.POST(
    jsonReq({ ids: ["ev-draft", "ev-approved", "ev-pending", "ev-rejected", "ev-inv"], action: "publish" })
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    success: true,
    count: 1,
    updated: 1,
    skipped: 4,
    status: "pending",
  });
  assert.equal(updateCalls.length, 1);
  assert.deepEqual(updateCalls[0].patch, { status: "pending" });
  const inFilter = updateCalls[0].filters.find((f) => f.op === "in" && f.col === "id");
  assert.deepEqual(inFilter?.val, ["ev-draft"]);
  assert.ok(updateCalls[0].filters.some((f) => f.op === "eq" && f.col === "status" && f.val === "draft"));
  assert.ok(updateCalls[0].filters.some((f) => f.op === "neq" && f.col === "kind" && f.val === "invitation"));

  const resNoDrafts = await mod.POST(
    jsonReq({ ids: ["ev-approved", "ev-pending", "ev-rejected"], action: "publish" })
  );
  assert.equal(resNoDrafts.status, 200);
  assert.deepEqual(await resNoDrafts.json(), {
    success: true,
    count: 0,
    updated: 0,
    skipped: 3,
    status: "pending",
  });
  assert.equal(updateCalls.length, 1);
});

test("EventsClient uses translated status.pending (Pending review / En attente de validation)", () => {
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, "messages", "en.json"), "utf8"));
  const fr = JSON.parse(fs.readFileSync(path.join(ROOT, "messages", "fr.json"), "utf8"));
  assert.equal(en.Events.status.pending, "Pending review");
  assert.equal(fr.Events.status.pending, "En attente de validation");

  const clientSrc = fs.readFileSync(path.join(ROOT, "app", "dashboard", "events", "EventsClient.tsx"), "utf8");
  assert.ok(clientSrc.includes('t("status.pending")'), "EventsClient must use t('status.pending')");
});
