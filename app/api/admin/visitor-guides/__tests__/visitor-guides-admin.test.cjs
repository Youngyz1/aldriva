const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadAdminGuidesRoutes(state) {
  const listRouteFile = path.join(ROOT, "app", "api", "admin", "visitor-guides", "route.ts");
  const itemRouteFile = path.join(ROOT, "app", "api", "admin", "visitor-guides", "[id]", "route.ts");

  const dbOps = [];
  const mockAdmin = {
    from(table) {
      const filters = [];
      let insertPayload = null;
      let updatePayload = null;
      const builder = {
        select() {
          return builder;
        },
        insert(payload) {
          insertPayload = payload;
          return builder;
        },
        update(payload) {
          updatePayload = payload;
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
        order() {
          return builder;
        },
        async maybeSingle() {
          const rows = (state.guides ?? []).filter((g) =>
            filters.every((f) => (f.op === "eq" ? g[f.col] === f.val : g[f.col] !== f.val))
          );
          return { data: rows[0] ?? null, error: null };
        },
        async single() {
          if (insertPayload) {
            const row = { id: "g-new", created_at: "2026-12-01T00:00:00Z", ...insertPayload };
            dbOps.push({ table, op: "insert", row });
            return { data: row, error: null };
          }
          if (updatePayload) {
            const id = filters.find((f) => f.col === "id" && f.op === "eq")?.val;
            const existing = (state.guides ?? []).find((g) => g.id === id) ?? {};
            const row = { ...existing, ...updatePayload };
            dbOps.push({ table, op: "update", id, row });
            return { data: row, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve) {
          dbOps.push({ table, op: "select" });
          resolve({ data: state.guides ?? [], error: null });
        },
      };
      return builder;
    },
  };

  const mocks = {
    "next/server": {
      NextResponse: {
        json(body, init = {}) {
          return { status: init.status ?? 200, async json() { return body; } };
        },
      },
    },
    [path.join(ROOT, "lib", "auth.ts")]: {
      isAdmin: async () => Boolean(state.isAdmin),
      getCurrentUser: async () => state.user ?? null,
    },
    [path.join(ROOT, "lib", "supabase-admin.ts")]: {
      createSupabaseAdmin: () => {
        state.adminCreated = (state.adminCreated ?? 0) + 1;
        return mockAdmin;
      },
    },
    [path.join(ROOT, "lib", "site-url.ts")]: {
      getSiteUrl: () => "https://aldriva.com",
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

  for (const f of [listRouteFile, itemRouteFile]) {
    delete require.cache[f];
  }

  try {
    return {
      listRoute: require(listRouteFile),
      itemRoute: require(itemRouteFile),
      dbOps,
    };
  } finally {
    require.extensions[".ts"] = origExt;
    Module._resolveFilename = origResolve;
    Module._load = origLoad;
  }
}

function jsonReq(body, origin = "https://aldriva.com") {
  const headers = new Map([
    ["origin", origin],
    ["content-type", "application/json"],
  ]);
  return {
    headers: { get: (k) => headers.get(k.toLowerCase()) ?? null },
    async json() {
      return body;
    },
  };
}

test("admin visitor-guides routes block non-admins and cross-origin writes", async () => {
  const nonAdminState = { isAdmin: false, user: { id: "u-1" }, guides: [] };
  const { listRoute, itemRoute } = loadAdminGuidesRoutes(nonAdminState);

  assert.equal((await listRoute.GET()).status, 403);
  assert.equal((await listRoute.POST(jsonReq({ slug: "a-b" }))).status, 403);
  assert.equal(
    (await itemRoute.PATCH(jsonReq({ status: "published" }), { params: Promise.resolve({ id: "g-1" }) })).status,
    403
  );
  assert.equal(nonAdminState.adminCreated ?? 0, 0, "must never create admin client before isAdmin()");

  const crossOriginState = { isAdmin: true, user: { id: "admin-1" }, guides: [] };
  const { listRoute: adminList, itemRoute: adminItem } = loadAdminGuidesRoutes(crossOriginState);
  assert.equal((await adminList.POST(jsonReq({ slug: "a-b" }, "https://evil.com"))).status, 403);
  assert.equal(
    (await adminItem.PATCH(jsonReq({ status: "draft" }, "https://evil.com"), { params: Promise.resolve({ id: "g-1" }) })).status,
    403
  );
});

test("admin visitor-guides validates EN/FR publish requirements, slug uniqueness, fee warnings, and unpublish", async () => {
  const existingGuide = {
    id: "g-1",
    slug: "invitations-overview",
    category: "invitations",
    status: "draft",
    title_en: "Invitations",
    body_en: "How invitations work.",
    keywords_en: [],
    title_fr: "",
    body_fr: "",
    keywords_fr: [],
    sort_order: 0,
    published_at: null,
  };

  const { listRoute, itemRoute, dbOps } = loadAdminGuidesRoutes({
    isAdmin: true,
    user: { id: "admin-1" },
    guides: [existingGuide],
  });

  // Duplicate slug -> 409
  const dupRes = await listRoute.POST(
    jsonReq({
      slug: "invitations-overview",
      category: "invitations",
      status: "draft",
      title_en: "Dup",
      body_en: "Body",
    })
  );
  assert.equal(dupRes.status, 409);

  // Publish without FR text -> 400
  const missingFr = await itemRoute.PATCH(
    jsonReq({ status: "published" }),
    { params: Promise.resolve({ id: "g-1" }) }
  );
  assert.equal(missingFr.status, 400);

  // Publish with EN + FR and a fee mention -> 200 with non-blocking warning + updated_by + published_at
  const pubRes = await itemRoute.PATCH(
    jsonReq({
      status: "published",
      title_fr: "Invitations",
      body_fr: "Coût de 5% ou $10 pour test.",
    }),
    { params: Promise.resolve({ id: "g-1" }) }
  );
  assert.equal(pubRes.status, 200);
  const pubBody = await pubRes.json();
  assert.equal(pubBody.guide.status, "published");
  assert.equal(pubBody.guide.updated_by, "admin-1");
  assert.ok(pubBody.guide.published_at);
  assert.ok(pubBody.warnings.length > 0);

  // Unpublish -> status 'draft', published_at null
  const unpubRes = await itemRoute.PATCH(
    jsonReq({ status: "draft" }),
    { params: Promise.resolve({ id: "g-1" }) }
  );
  assert.equal(unpubRes.status, 200);
  const unpubBody = await unpubRes.json();
  assert.equal(unpubBody.guide.status, "draft");
  assert.equal(unpubBody.guide.published_at, null);
  assert.ok(dbOps.some((o) => o.op === "update"));
});
