/**
 * lib/ai/registry/__tests__/menu-items-entity.test.cjs
 *
 * Registry-mechanics coverage for the first ported read tool (searchMenu,
 * commit 2). Does NOT re-test searchMenu's own filtering/mapping behavior —
 * that's unchanged and still covered by lib/ai/__tests__/organizer-ai-round1.test.cjs.
 * This file covers only what the registry port adds: the scope resolver's
 * cross-tenant behavior for the "direct" kind, safeColumns enforcement (no
 * "*", no extra columns), and that the entity's declared capability matches
 * what gates the tool.
 */
"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../../..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://mock-test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";

const originalResolveFilename = Module._resolveFilename;
require.extensions[".ts"] = function compileTs(module, filename) {
  const source = require("node:fs").readFileSync(filename, "utf8");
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

test("menu_items entity: direct scope resolves to exactly this tenant's id, never a cross-tenant value", async () => {
  const { resolveScope } = require("@/lib/ai/registry/scope-resolver");
  const { MENU_ITEMS_SEARCH_ENTITY } = require("@/lib/ai/registry/entities/menu-items");

  const tenantA = "11111111-1111-4111-a111-111111111111";
  const tenantB = "22222222-2222-4222-a222-222222222222";

  const resolvedA = await resolveScope(MENU_ITEMS_SEARCH_ENTITY.scope, tenantA);
  assert.deepEqual(resolvedA, { column: "organizer_id", value: tenantA });

  const resolvedB = await resolveScope(MENU_ITEMS_SEARCH_ENTITY.scope, tenantB);
  assert.deepEqual(resolvedB, { column: "organizer_id", value: tenantB });
  assert.notEqual(resolvedA.value, resolvedB.value, "two tenants must never resolve to the same scope value");
});

test("menu_items entity: searchMenu selects only safeColumns, never '*' or an unlisted column", async () => {
  let capturedSelect = null;
  const fakeAdmin = {
    from: (table) => {
      assert.equal(table, "menu_items");
      return {
        select: (columns) => {
          capturedSelect = columns;
          return {
            eq: () => ({
              ilike: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }),
              order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }),
            }),
          };
        },
      };
    },
  };
  adminModule.createSupabaseAdmin = () => fakeAdmin;

  const { searchMenu } = require("@/lib/ai/organizer-tools");
  const { MENU_ITEMS_SEARCH_ENTITY } = require("@/lib/ai/registry/entities/menu-items");

  await searchMenu({ tenantId: "11111111-1111-4111-a111-111111111111", userId: "user-1" }, {});

  assert.ok(capturedSelect, "select() must have been called");
  assert.notEqual(capturedSelect.trim(), "*", "must never select '*'");
  const selectedColumns = capturedSelect.split(",").map((c) => c.trim());
  assert.deepEqual(
    selectedColumns.sort(),
    [...MENU_ITEMS_SEARCH_ENTITY.safeColumns].sort(),
    "selected columns must exactly match the entity's safeColumns allowlist"
  );
});

test("menu_items entity: declared capability matches the tool's actual capability gate", () => {
  const { MENU_ITEMS_SEARCH_ENTITY } = require("@/lib/ai/registry/entities/menu-items");
  const { getToolsForCapabilities } = require("@/lib/ai/organizer-tools");

  const capsWithMenu = {
    capabilities: [],
    offerings: [],
    businessTypes: [],
    hasMenu: true,
    hasProducts: false,
    hasServices: false,
    hasRentals: false,
    hasBookingsOrReservations: false,
  };
  const capsWithoutMenu = { ...capsWithMenu, hasMenu: false };

  assert.equal(MENU_ITEMS_SEARCH_ENTITY.capability, "hasMenu");
  assert.ok(
    getToolsForCapabilities(capsWithMenu).some((t) => t.name === MENU_ITEMS_SEARCH_ENTITY.toolName),
    "tool must be offered when hasMenu is true"
  );
  assert.ok(
    !getToolsForCapabilities(capsWithoutMenu).some((t) => t.name === MENU_ITEMS_SEARCH_ENTITY.toolName),
    "tool must not be offered when hasMenu is false"
  );
});
