/**
 * lib/ai/registry/__tests__/set-menu-item-sold-out-action.test.cjs
 *
 * Commit 9: setMenuItemSoldOut ported onto the registry as a FreeActionDefinition
 * (no stored proposal/confirm step — it executes immediately, gated by role +
 * capability at call time). lib/ai/organizer-tools.ts's setMenuItemSoldOut() is now a
 * thin wrapper around SET_MENU_ITEM_SOLD_OUT_ACTION's fields/minimumRole/execute.
 *
 * Does NOT re-test the column-level-write invariant via the organizer-tools.ts wrapper
 * (unchanged, covered by lib/ai/__tests__/organizer-ai-round1.test.cjs's
 * "setMenuItemSoldOut writes only is_sold_out and updated_at..." test, which must keep
 * passing unedited) or the capability-aware Restaurant/Store/Rental tool-list tests in
 * that same file. This file covers only what the port itself adds: the definition's own
 * metadata, the registry executor unit in isolation, and the capability gate end-to-end
 * for this specific tool (capability-gate.test.cjs only covers searchMenu).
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

const TENANT_A = "11111111-1111-4111-a111-111111111111";
const TENANT_B = "22222222-2222-4222-a222-222222222222";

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

// ── definition metadata ──────────────────────────────────────────────────────

test("SET_MENU_ITEM_SOLD_OUT_ACTION: minimumRole matches ENTITY_ROLES_CONTENT_WRITE exactly (not widened)", () => {
  const { SET_MENU_ITEM_SOLD_OUT_ACTION } = require("@/lib/ai/registry/actions/set-menu-item-sold-out");
  const { ENTITY_ROLES_CONTENT_WRITE } = require("@/lib/entity-auth");
  assert.deepEqual([...SET_MENU_ITEM_SOLD_OUT_ACTION.minimumRole], [...ENTITY_ROLES_CONTENT_WRITE]);
});

test("SET_MENU_ITEM_SOLD_OUT_ACTION: capability is hasMenu, writableColumns is exactly is_sold_out + updated_at", () => {
  const { SET_MENU_ITEM_SOLD_OUT_ACTION } = require("@/lib/ai/registry/actions/set-menu-item-sold-out");
  assert.equal(SET_MENU_ITEM_SOLD_OUT_ACTION.capability, "hasMenu");
  assert.deepEqual([...SET_MENU_ITEM_SOLD_OUT_ACTION.writableColumns], ["is_sold_out", "updated_at"]);
  assert.deepEqual(Object.keys(SET_MENU_ITEM_SOLD_OUT_ACTION.fields).sort(), ["isSoldOut", "menuItemId"]);
});

// ── wrong role ────────────────────────────────────────────────────────────────

test("wrong role (viewer): executeOrganizerTool refuses setMenuItemSoldOut before any write", async () => {
  const { executeOrganizerTool } = require("@/lib/ai/organizer-tools");
  const ctx = {
    tenantId: TENANT_A,
    userId: "user-123",
    role: "viewer",
    capabilities: baseCaps({ hasMenu: true }),
  };
  await assert.rejects(
    () => executeOrganizerTool("setMenuItemSoldOut", { menuItemId: "item-1", isSoldOut: true }, ctx),
    /permission denied/i
  );
});

// ── cross-tenant ──────────────────────────────────────────────────────────────

test("cross-tenant: the registry executor never matches an item scoped to a different tenant", async () => {
  const fakeAdmin = {
    from: (table) => {
      assert.equal(table, "menu_items");
      const filters = {};
      return {
        select: () => ({
          eq(col, val) {
            filters[col] = val;
            return this;
          },
          maybeSingle: () =>
            Promise.resolve(
              filters.organizer_id === TENANT_A
                ? { data: { id: "item-1", name: "Burger", is_sold_out: false }, error: null }
                : { data: null, error: null }
            ),
        }),
      };
    },
  };
  adminModule.createSupabaseAdmin = () => fakeAdmin;

  const { executeSetMenuItemSoldOut } = require("@/lib/ai/registry/actions/set-menu-item-sold-out-executor");

  await assert.rejects(
    () =>
      executeSetMenuItemSoldOut(
        { menuItemId: "item-1", isSoldOut: true },
        { tenantId: TENANT_B, userId: "user-123", role: "manager" }
      ),
    /not found in this organization/i
  );
});

// ── column-level write (registry executor, unit-level) ──────────────────────

test("column-level write: the registry executor writes exactly is_sold_out + updated_at, scoped by organizer_id", async () => {
  const updateCalls = [];
  const fakeAdmin = {
    from: (table) => {
      assert.equal(table, "menu_items");
      const filters = {};
      let updatePayload = null;
      return {
        select: () => ({
          eq(col, val) {
            filters[col] = val;
            return this;
          },
          maybeSingle: () => Promise.resolve({ data: { id: "item-1", name: "Burger", is_sold_out: false }, error: null }),
        }),
        update: (payload) => {
          updatePayload = payload;
          const updateFilters = {};
          const chain = {
            eq(col, val) {
              updateFilters[col] = val;
              updateCalls.push({ payload: updatePayload, filters: updateFilters });
              return this;
            },
            then: (resolve) => Promise.resolve({ error: null }).then(resolve),
          };
          return chain;
        },
      };
    },
  };
  adminModule.createSupabaseAdmin = () => fakeAdmin;

  const { executeSetMenuItemSoldOut } = require("@/lib/ai/registry/actions/set-menu-item-sold-out-executor");

  await executeSetMenuItemSoldOut(
    { menuItemId: "item-1", isSoldOut: true },
    { tenantId: TENANT_A, userId: "user-123", role: "manager" }
  );

  const lastUpdate = updateCalls[updateCalls.length - 1];
  assert.deepEqual(Object.keys(lastUpdate.payload).sort(), ["is_sold_out", "updated_at"]);
  assert.equal(lastUpdate.filters.organizer_id, TENANT_A);
});

// ── capability gate end-to-end ───────────────────────────────────────────────

test("capability gate: no menu rows excludes/refuses setMenuItemSoldOut; menu rows include/allow it", async () => {
  const { getToolsForCapabilities, executeOrganizerTool } = require("@/lib/ai/organizer-tools");

  const noMenuCaps = baseCaps({ hasMenu: false });
  assert.ok(!getToolsForCapabilities(noMenuCaps).some((t) => t.name === "setMenuItemSoldOut"));
  await assert.rejects(
    () =>
      executeOrganizerTool(
        "setMenuItemSoldOut",
        { menuItemId: "item-1", isSoldOut: true },
        { tenantId: TENANT_A, userId: "user-123", role: "manager", capabilities: noMenuCaps }
      ),
    /does not have a food or beverage menu/i
  );

  const menuCaps = baseCaps({ hasMenu: true });
  assert.ok(getToolsForCapabilities(menuCaps).some((t) => t.name === "setMenuItemSoldOut"));

  const fakeAdmin = {
    from: (table) => {
      if (table === "ai_kill_switches") {
        const empty = () => Promise.resolve({ data: [], error: null });
        return { select: () => ({ is: empty, eq: empty }) };
      }
      assert.equal(table, "menu_items");
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: { id: "item-1", name: "Burger", is_sold_out: false }, error: null }),
            }),
          }),
        }),
        update: () => ({
          eq: () => ({ eq: () => Promise.resolve({ error: null }) }),
        }),
      };
    },
  };
  adminModule.createSupabaseAdmin = () => fakeAdmin;

  const result = await executeOrganizerTool(
    "setMenuItemSoldOut",
    { menuItemId: "item-1", isSoldOut: true },
    { tenantId: TENANT_A, userId: "user-123", role: "manager", capabilities: menuCaps }
  );
  assert.equal(result.success, true);
  assert.equal(result.isSoldOut, true);
});

// ── source-level: the last hardcoded caps.hasMenu pair is gone ─────────────

test("source: getToolsForCapabilities and executeOrganizerTool derive setMenuItemSoldOut's gate from the registry entity", () => {
  const source = fs.readFileSync(path.join(ROOT, "lib", "ai", "organizer-tools.ts"), "utf8");
  assert.ok(
    source.includes("isEntityAvailable(SET_MENU_ITEM_SOLD_OUT_ACTION, caps)"),
    "both getToolsForCapabilities and executeOrganizerTool must derive the gate from the entity"
  );
  const callCount = source.split("isEntityAvailable(SET_MENU_ITEM_SOLD_OUT_ACTION, caps)").length - 1;
  assert.ok(callCount >= 2, `expected at least 2 call sites, found ${callCount}`);
});
