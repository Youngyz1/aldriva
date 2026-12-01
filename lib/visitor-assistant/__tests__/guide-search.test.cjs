const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadGuidesWithMock(mockState) {
  const targetFile = path.join(ROOT, "lib", "visitor-assistant", "guides.ts");
  const calls = [];

  const mockAdmin = {
    from(table) {
      const state = { table, filters: [], textSearches: [], ors: [], limitVal: null };
      const builder = {
        select(cols) {
          state.selectCols = cols;
          return builder;
        },
        eq(col, val) {
          state.filters.push({ col, val });
          return builder;
        },
        textSearch(col, query, opts) {
          state.textSearches.push({ col, query, opts });
          return builder;
        },
        or(expr) {
          state.ors.push(expr);
          return builder;
        },
        order() {
          return builder;
        },
        limit(n) {
          state.limitVal = n;
          return builder;
        },
        then(resolve) {
          calls.push(state);
          if (mockState.throwError) {
            throw new Error("DB down");
          }
          if (mockState.error) {
            resolve({ data: null, error: { message: mockState.error } });
            return;
          }
          const rows = (mockState.rows ?? []).filter((r) => {
            for (const f of state.filters) {
              if (r[f.col] !== f.val) return false;
            }
            if (state.textSearches.length > 0 && mockState.ftsEmpty) {
              return false;
            }
            return true;
          });
          resolve({ data: rows.slice(0, state.limitVal ?? rows.length), error: null });
        },
      };
      return builder;
    },
  };

  const mocks = {
    [path.join(ROOT, "lib", "supabase-admin.ts")]: {
      createSupabaseAdmin: () => mockAdmin,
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
    const resolved = Module._resolveFilename(request, parent, isMain);
    if (mocks[resolved]) return mocks[resolved];
    return origLoad.call(this, request, parent, isMain);
  };

  delete require.cache[targetFile];
  try {
    return { mod: require(targetFile), calls };
  } finally {
    require.extensions[".ts"] = origExt;
    Module._resolveFilename = origResolve;
    Module._load = origLoad;
  }
}

const SAMPLE_ROWS = [
  {
    slug: "invitations-guide",
    category: "invitations",
    status: "published",
    title_en: "Private Invitations",
    body_en: "How to create private invitations.",
    title_fr: "Invitations privées",
    body_fr: "Comment créer des invitations privées.",
  },
  {
    slug: "internal-draft-guide",
    category: "invitations",
    status: "draft",
    title_en: "Secret Draft",
    body_en: "Should never appear.",
    title_fr: "Brouillon secret",
    body_fr: "Ne doit jamais apparaître.",
  },
];

test("searchVisitorGuides filters to published only and uses EN/FR FTS columns", async () => {
  const { mod: enMod, calls: enCalls } = loadGuidesWithMock({ rows: SAMPLE_ROWS });
  const enResults = await enMod.searchVisitorGuides("invitations", "en");
  assert.equal(enResults.length, 1);
  assert.equal(enResults[0].slug, "invitations-guide");
  assert.equal(enResults[0].title, "Private Invitations");
  assert.deepEqual(enCalls[0].filters, [{ col: "status", val: "published" }]);
  assert.equal(enCalls[0].textSearches[0].col, "search_tsv_en");
  assert.equal(enCalls[0].textSearches[0].opts.config, "english");

  const { mod: frMod, calls: frCalls } = loadGuidesWithMock({ rows: SAMPLE_ROWS });
  const frResults = await frMod.searchVisitorGuides("invitations", "fr");
  assert.equal(frResults.length, 1);
  assert.equal(frResults[0].title, "Invitations privées");
  assert.deepEqual(frCalls[0].filters, [{ col: "status", val: "published" }]);
  assert.equal(frCalls[0].textSearches[0].col, "search_tsv_fr");
  assert.equal(frCalls[0].textSearches[0].opts.config, "french");
});

test("searchVisitorGuides falls back to ILIKE when FTS returns empty and handles errors safely", async () => {
  const { mod: fallbackMod, calls: fallbackCalls } = loadGuidesWithMock({
    rows: SAMPLE_ROWS,
    ftsEmpty: true,
  });
  const fallbackRes = await fallbackMod.searchVisitorGuides("inv", "fr");
  assert.equal(fallbackCalls.length, 2);
  assert.ok(fallbackCalls[1].ors[0].includes("title_fr.ilike.%inv%"));
  assert.equal(fallbackRes.length, 1);

  const { mod: errMod } = loadGuidesWithMock({ throwError: true });
  assert.deepEqual(await errMod.searchVisitorGuides("invitations", "en"), []);
  assert.deepEqual(await errMod.searchVisitorGuides("   ", "en"), []);
});
