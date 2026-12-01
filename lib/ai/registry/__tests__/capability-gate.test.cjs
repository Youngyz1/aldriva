/**
 * lib/ai/registry/__tests__/capability-gate.test.cjs
 *
 * Commit 7: the searchMenu gate used to be hardcoded twice in
 * lib/ai/organizer-tools.ts (caps.hasMenu in getToolsForCapabilities and again in
 * executeOrganizerTool) even though MENU_ITEMS_SEARCH_ENTITY.capability already
 * declares "hasMenu" — a capability that existed but nothing read. Both call sites now
 * derive the gate from isEntityAvailable(MENU_ITEMS_SEARCH_ENTITY, caps) instead.
 *
 * setMenuItemSoldOut (a different tool, sharing the same hasMenu flag) deliberately
 * keeps its own hardcoded caps.hasMenu check — commit 7 only touches searchMenu.
 *
 * Does NOT re-test searchMenu's own filtering/mapping behavior (unchanged, covered by
 * lib/ai/__tests__/organizer-ai-round1.test.cjs) or the scope/safeColumns mechanics
 * (unchanged, covered by lib/ai/registry/__tests__/menu-items-entity.test.cjs, including
 * its own pre-existing "declared capability matches the tool's actual capability gate"
 * test, which must keep passing unedited).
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

process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://mock-test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";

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

const ORGANIZER_TOOLS_PATH = path.join(ROOT, "lib", "ai", "organizer-tools.ts");

function baseCaps(overrides) {
  return {
    capabilities: [],
    offerings: [],
    businessTypes: [],
    hasMenu: false,
    hasProducts: false,
    hasServices: false,
    hasRentals: false,
    hasBookingsOrReservations: false,
    ...overrides,
  };
}

// ── a. isEntityAvailable helper ─────────────────────────────────────────────

test("isEntityAvailable: capability undefined -> always true, regardless of caps", () => {
  const { isEntityAvailable } = require("@/lib/ai/registry/capability-gate");
  const entityWithNoCapability = { toolName: "x", table: "x", scope: { kind: "direct", column: "x" }, safeColumns: [] };
  assert.equal(isEntityAvailable(entityWithNoCapability, baseCaps()), true);
  assert.equal(isEntityAvailable(entityWithNoCapability, baseCaps({ hasMenu: false })), true);
});

test("isEntityAvailable: capability true -> true, false -> false", () => {
  const { isEntityAvailable } = require("@/lib/ai/registry/capability-gate");
  const entity = {
    toolName: "x",
    table: "x",
    scope: { kind: "direct", column: "x" },
    safeColumns: [],
    capability: "hasMenu",
  };
  assert.equal(isEntityAvailable(entity, baseCaps({ hasMenu: true })), true);
  assert.equal(isEntityAvailable(entity, baseCaps({ hasMenu: false })), false);
});

test("isEntityAvailable: unknown capability name -> false (fail closed, no guessing)", () => {
  const { isEntityAvailable } = require("@/lib/ai/registry/capability-gate");
  const entity = {
    toolName: "x",
    table: "x",
    scope: { kind: "direct", column: "x" },
    safeColumns: [],
    capability: "hasSomethingThatDoesNotExist",
  };
  assert.equal(isEntityAvailable(entity, baseCaps()), false);
});

test("isEntityAvailable: non-boolean truthy values (1, 'true') -> false (fail closed)", () => {
  const { isEntityAvailable } = require("@/lib/ai/registry/capability-gate");
  const entity = {
    toolName: "x",
    table: "x",
    scope: { kind: "direct", column: "x" },
    safeColumns: [],
    capability: "hasMenu",
  };
  assert.equal(isEntityAvailable(entity, baseCaps({ hasMenu: 1 })), false);
  assert.equal(isEntityAvailable(entity, baseCaps({ hasMenu: "true" })), false);
});

// ── b. end-to-end gating via getToolsForCapabilities / executeOrganizerTool ─

test("no menu rows (hasMenu false): getToolsForCapabilities excludes searchMenu, executeOrganizerTool refuses it", async () => {
  const { getToolsForCapabilities, executeOrganizerTool } = require("@/lib/ai/organizer-tools");

  const caps = baseCaps({ hasMenu: false });
  const toolNames = getToolsForCapabilities(caps).map((t) => t.name);
  assert.ok(!toolNames.includes("searchMenu"), "no-menu business must not be offered searchMenu");

  const ctx = {
    tenantId: "11111111-1111-4111-a111-111111111111",
    userId: "user-123",
    role: "manager",
    capabilities: caps,
  };
  await assert.rejects(
    () => executeOrganizerTool("searchMenu", { query: "soup" }, ctx),
    /does not have a food or beverage menu/i
  );
});

test("has menu rows (hasMenu true): getToolsForCapabilities includes searchMenu, executeOrganizerTool executes it", async () => {
  const fakeAdmin = {
    from: (table) => {
      assert.equal(table, "menu_items");
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: () =>
                Promise.resolve({
                  data: [
                    {
                      id: "item-1",
                      name: "Soup",
                      description: "Tomato soup",
                      price: 5,
                      is_active: true,
                      is_sold_out: false,
                      dietary_tags: [],
                    },
                  ],
                  error: null,
                }),
            }),
          }),
        }),
      };
    },
  };
  adminModule.createSupabaseAdmin = () => fakeAdmin;

  const { getToolsForCapabilities, executeOrganizerTool } = require("@/lib/ai/organizer-tools");

  const caps = baseCaps({ hasMenu: true });
  const toolNames = getToolsForCapabilities(caps).map((t) => t.name);
  assert.ok(toolNames.includes("searchMenu"), "menu business must be offered searchMenu");

  const ctx = {
    tenantId: "11111111-1111-4111-a111-111111111111",
    userId: "user-123",
    role: "manager",
    capabilities: caps,
  };
  const result = await executeOrganizerTool("searchMenu", {}, ctx);
  assert.equal(result.count, 1);
  assert.equal(result.items[0].name, "Soup");
});

// ── c. source-level: single source, no duplicated literal hasMenu check for searchMenu ─

test("source: neither getToolsForCapabilities nor executeOrganizerTool hardcodes a searchMenu/hasMenu literal any more", () => {
  const source = fs.readFileSync(ORGANIZER_TOOLS_PATH, "utf8");

  assert.ok(
    !source.includes('(toolName === "searchMenu" || toolName === "setMenuItemSoldOut")'),
    "the old combined searchMenu+setMenuItemSoldOut hasMenu literal must be gone"
  );

  const isEntityAvailableCallCount = source.split("isEntityAvailable(MENU_ITEMS_SEARCH_ENTITY, caps)").length - 1;
  assert.ok(
    isEntityAvailableCallCount >= 2,
    `expected at least 2 call sites (getToolsForCapabilities + executeOrganizerTool), found ${isEntityAvailableCallCount}`
  );

  assert.ok(
    source.includes('import { isEntityAvailable } from "./registry/capability-gate"'),
    "must import isEntityAvailable from the registry capability-gate module"
  );
});

// ── d. fixtures: edge-case businesses with no menu never crash ─────────────

test("fixtures: General Clinic (no menu rows) and a business with no business_type both lack searchMenu, no crash", () => {
  const { getToolsForCapabilities } = require("@/lib/ai/organizer-tools");

  const clinicCaps = baseCaps({ businessTypes: ["General Clinic"], hasServices: true, hasMenu: false });
  const clinicToolNames = getToolsForCapabilities(clinicCaps).map((t) => t.name);
  assert.ok(!clinicToolNames.includes("searchMenu"), "General Clinic must not be offered searchMenu");

  // A business whose business_type was never set resolves to an empty businessTypes
  // array (loadOrganizerCapabilities filters out falsy business_type values) -- not a
  // null passed straight through.
  const unknownTypeCaps = baseCaps({ businessTypes: [], hasMenu: false });
  const unknownToolNames = getToolsForCapabilities(unknownTypeCaps).map((t) => t.name);
  assert.ok(!unknownToolNames.includes("searchMenu"), "a business with no business_type must not be offered searchMenu");
});
