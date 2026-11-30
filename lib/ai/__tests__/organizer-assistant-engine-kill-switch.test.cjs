/**
 * lib/ai/__tests__/organizer-assistant-engine-kill-switch.test.cjs
 *
 * Commit 14a: runOrganizerAssistantTurn's "all"-only early gate (before
 * capability resolution), the deterministic hours path's exact-text
 * passthrough under a block, the model tool-call loop's exact-text handling
 * (never paraphrased, never a second model call), and the "a write or
 * proposal already succeeded this turn" reporting requirement for both the
 * proposal case and the sold-out (free-action) case.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../..");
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

let mockKillSwitchQueue = null; // function(scope) -> rows, or null -> always []
let killSwitchQueryCount = 0;
const dbCalls = [];
let mockMenuItemRows = [
  { id: "menu-1", organizer_id: "22222222-2222-2222-2222-222222222222", name: "Burger", price: 9.99, is_sold_out: false },
];

class FakeQueryBuilder {
  constructor(table) {
    this.table = table;
    this.filters = {};
    this.updatePayload = null;
  }
  select() { return this; }
  eq(col, val) { this.filters[col] = val; this._scope = "org"; return this; }
  is() { this._scope = "global"; return this; }
  insert(payload) {
    dbCalls.push({ action: "insert", table: this.table, payload });
    this._inserted = { id: `${this.table}-1`, ...payload };
    return this;
  }
  update(payload) {
    this.updatePayload = payload;
    dbCalls.push({ action: "update", table: this.table, payload });
    return this;
  }
  async single() {
    if (this.table === "organizer_ai_proposals") return { data: this._inserted, error: null };
    return { data: null, error: null };
  }
  async maybeSingle() {
    if (this.table === "menu_items") {
      const row = mockMenuItemRows.find((r) => r.id === this.filters.id);
      return row ? { data: row, error: null } : { data: null, error: null };
    }
    return { data: null, error: null };
  }
  then(resolve, reject) {
    if (this.table === "ai_kill_switches") {
      killSwitchQueryCount++;
      const rows = mockKillSwitchQueue ? mockKillSwitchQueue(this._scope, killSwitchQueryCount) : [];
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    }
    return Promise.resolve({ data: null, error: null }).then(resolve, reject);
  }
}

adminModule.createSupabaseAdmin = () => ({ from: (table) => new FakeQueryBuilder(table) });

const { runOrganizerAssistantTurn } = require("@/lib/ai/organizer-assistant-engine");
const organizerToolsModule = require("@/lib/ai/organizer-tools");
const tenantProviderModule = require("@/lib/ai/tenant-provider");
const { t } = require("@/lib/ai/messages");

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;

let capabilityLoadCount = 0;

function resetState() {
  dbCalls.length = 0;
  killSwitchQueryCount = 0;
  mockKillSwitchQueue = null;
  capabilityLoadCount = 0;
  organizerToolsModule.loadOrganizerCapabilities = async () => {
    capabilityLoadCount++;
    return BASE_CAPS;
  };
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
  mockMenuItemRows = [
    { id: "menu-1", organizer_id: TENANT_ID, name: "Burger", price: 9.99, is_sold_out: false },
    { id: "menu-2", organizer_id: TENANT_ID, name: "Fries", price: 4.99, is_sold_out: false },
  ];
}

const TENANT_ID = "22222222-2222-2222-2222-222222222222";
const BASE_CAPS = {
  capabilities: [],
  offerings: [],
  businessTypes: ["restaurant"],
  hasMenu: true,
  hasProducts: true,
  hasServices: false,
  hasRentals: false,
  hasBookingsOrReservations: false,
  hasWebsite: true,
};
const BASE_CTX = { tenantId: TENANT_ID, userId: "user-1", role: "owner", capabilities: BASE_CAPS };

test.after(() => {
  organizerToolsModule.loadOrganizerCapabilities = originalLoadOrganizerCapabilities;
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
});

// ── "all" gate, before capability resolution ────────────────────────────────

test("runOrganizerAssistantTurn: 'all' mode returns the exact disabled text before any capability resolution", async () => {
  resetState();
  mockKillSwitchQueue = () => [{ organizer_id: null, mode: "all" }];
  const result = await runOrganizerAssistantTurn("What are our hours today?", [], BASE_CTX);
  assert.equal(result.text, t("ai_disabled", "en"));
  assert.equal(result.proposal, null);
  assert.equal(result.toolStepsCount, 0);
  assert.equal(result.refusalReason, "ai_disabled");
  assert.equal(capabilityLoadCount, 0, "capability resolution must never run once 'all' blocks the turn");
});

test("runOrganizerAssistantTurn: 'writes' mode does NOT trigger the engine's own 'all'-only gate", async () => {
  resetState();
  mockKillSwitchQueue = (scope) => (scope === "global" ? [{ organizer_id: null, mode: "writes" }] : []);
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "Here is your summary.", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });
  const result = await runOrganizerAssistantTurn("What is our revenue this month?", [], BASE_CTX);
  assert.notEqual(result.refusalReason, "ai_disabled");
});

// ── Deterministic hours path: exact text, no model call ─────────────────────

test("hours path: a 'writes' block returns the exact catalog text verbatim, no model call", async () => {
  resetState();
  mockKillSwitchQueue = (scope) => (scope === "global" ? [{ organizer_id: null, mode: "writes" }] : []);
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };
  const result = await runOrganizerAssistantTurn("close on sundays", [], BASE_CTX);
  assert.equal(result.text, t("ai_writes_paused", "en"));
  assert.equal(result.proposal, null);
  assert.equal(providerCalled, false, "the deterministic hours shortcut must never call the model");
});

// ── Model tool-call loop: exact text, no paraphrase, no second model call ──

test("model loop: a blocked write tool call returns the exact catalog text, never paraphrased, loop stops immediately", async () => {
  resetState();
  mockKillSwitchQueue = (scope) => (scope === "global" ? [{ organizer_id: null, mode: "writes" }] : []);
  let toolCallInvocations = 0;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      toolCallInvocations++;
      return {
        text: "",
        toolCalls: [{ id: "1", function: { name: "setMenuItemSoldOut", arguments: JSON.stringify({ menuItemId: "menu-1", isSoldOut: true }) } }],
      };
    },
    // A distinctive, DIFFERENT string -- if the model ever got a second turn and this
    // were returned instead of the exact catalog text, the assertion below would fail,
    // proving no paraphrase path was taken.
    generateText: async () => ({ text: "I went ahead and marked that item as sold out for you!" }),
  });

  const result = await runOrganizerAssistantTurn("mark the burger sold out", [], BASE_CTX);
  assert.equal(result.text, t("ai_writes_paused", "en"));
  assert.equal(result.proposal, null);
  assert.equal(toolCallInvocations, 1, "the loop must stop after the block, never calling the model a second time");
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 0);
});

// ── "Already succeeded this turn" -- proposal case ──────────────────────────

test("model loop: a proposal already drafted this turn is kept and reported, with the disabled text appended (never 'Nothing was changed')", async () => {
  resetState();
  let queryNumber = 0;
  // First assertWritesAllowed call (proposePromoCode's gate check): fully allowed.
  // Everything after that (a hypothetical second write in the same turn): "all".
  // Query budget: the engine's own upfront "all"-only gate consumes queries
  // 1-2 (must read "allowed" so the turn proceeds); the first tool call's
  // own assertWritesAllowed consumes queries 3-4 (must also read "allowed"
  // so the first write succeeds); everything from query 5 onward (the
  // SECOND tool call's assertWritesAllowed) reads "all", modeling the
  // switch flipping mid-turn.
  mockKillSwitchQueue = (_scope, n) => (n <= 4 ? [] : [{ organizer_id: null, mode: "all" }]);

  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({
      text: "",
      toolCalls: [
        { id: "1", function: { name: "proposePromoCode", arguments: JSON.stringify({ code: "SAVE10", discountType: "percentage", discountValue: 10 }) } },
        { id: "2", function: { name: "setMenuItemSoldOut", arguments: JSON.stringify({ menuItemId: "menu-1", isSoldOut: true }) } },
      ],
    }),
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("apply a promo and mark the burger sold out", [], BASE_CTX);

  assert.ok(result.proposal, "the already-drafted proposal must still be returned (the card must still render)");
  assert.ok(result.text.includes("I have drafted a proposal for:"), "the success report must still describe the proposal using server data");
  assert.ok(result.text.includes(t("ai_disabled", "en")), "the disabled text must be appended");
  assert.ok(!result.text.includes("Nothing was changed"), "must never claim nothing changed when a proposal WAS created");
  assert.equal(dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals").length, 1);
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 0, "the second, blocked write must not have mutated anything");
});

// ── "Already succeeded this turn" -- sold-out (free-action) case ───────────

test("model loop: a sold-out change already applied this turn is reported (not silently dropped), with the disabled text appended", async () => {
  resetState();
  // Query budget: the engine's own upfront "all"-only gate consumes queries
  // 1-2 (must read "allowed" so the turn proceeds); the first tool call's
  // own assertWritesAllowed consumes queries 3-4 (must also read "allowed"
  // so the first write succeeds); everything from query 5 onward (the
  // SECOND tool call's assertWritesAllowed) reads "all", modeling the
  // switch flipping mid-turn.
  mockKillSwitchQueue = (_scope, n) => (n <= 4 ? [] : [{ organizer_id: null, mode: "all" }]);

  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({
      text: "",
      toolCalls: [
        { id: "1", function: { name: "setMenuItemSoldOut", arguments: JSON.stringify({ menuItemId: "menu-1", isSoldOut: true }) } },
        { id: "2", function: { name: "proposePromoCode", arguments: JSON.stringify({ code: "SAVE10", discountType: "percentage", discountValue: 10 }) } },
      ],
    }),
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("mark the burger sold out and apply a promo", [], BASE_CTX);

  assert.equal(result.proposal, null, "no proposal was created on this path -- only the free action succeeded");
  assert.ok(result.text.includes(t("ai_disabled", "en")), "the disabled text must be appended");
  assert.ok(!result.text.includes("Nothing was changed"), "must never claim nothing changed when the sold-out write DID happen");
  assert.ok(
    result.text.includes("Burger is now marked as sold out."),
    `expected a server-data-built report naming the item and its sold-out state, got: ${result.text}`
  );
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 1, "the sold-out write must have actually happened");
  assert.equal(dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals").length, 0, "the second, blocked proposal must never have been stored");
});

test("model loop: TWO applied free-write changes before a block are BOTH reported, with the disabled text appended", async () => {
  resetState();
  mockKillSwitchQueue = (_scope, n) => (n <= 6 ? [] : [{ organizer_id: null, mode: "all" }]);

  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({
      text: "",
      toolCalls: [
        { id: "1", function: { name: "setMenuItemSoldOut", arguments: JSON.stringify({ menuItemId: "menu-1", isSoldOut: true }) } },
        { id: "2", function: { name: "setMenuItemSoldOut", arguments: JSON.stringify({ menuItemId: "menu-2", isSoldOut: true }) } },
        { id: "3", function: { name: "proposePromoCode", arguments: JSON.stringify({ code: "SAVE10", discountType: "percentage", discountValue: 10 }) } },
      ],
    }),
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("mark both items sold out and apply a promo", [], BASE_CTX);

  assert.equal(result.proposal, null);
  assert.ok(result.text.includes("Burger is now marked as sold out."), result.text);
  assert.ok(result.text.includes("Fries is now marked as sold out."), result.text);
  assert.ok(result.text.includes(t("ai_disabled", "en")));
  assert.ok(!result.text.includes("Nothing was changed"));
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 2, "both sold-out writes must have actually happened");
  assert.equal(dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals").length, 0, "the third, blocked proposal must never have been stored");
});

test("model loop: a proposal AND a free write before a block are BOTH reported, with the disabled text appended", async () => {
  resetState();
  mockKillSwitchQueue = (_scope, n) => (n <= 6 ? [] : [{ organizer_id: null, mode: "all" }]);

  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({
      text: "",
      toolCalls: [
        { id: "1", function: { name: "proposePromoCode", arguments: JSON.stringify({ code: "SAVE10", discountType: "percentage", discountValue: 10 }) } },
        { id: "2", function: { name: "setMenuItemSoldOut", arguments: JSON.stringify({ menuItemId: "menu-1", isSoldOut: true }) } },
        { id: "3", function: { name: "setMenuItemSoldOut", arguments: JSON.stringify({ menuItemId: "menu-2", isSoldOut: true }) } },
      ],
    }),
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("apply a promo and mark both items sold out", [], BASE_CTX);

  assert.ok(result.proposal, "the proposal that succeeded first must still be returned");
  assert.ok(result.text.includes("I have drafted a proposal for:"), result.text);
  assert.ok(result.text.includes("Burger is now marked as sold out."), result.text);
  assert.ok(result.text.includes(t("ai_disabled", "en")));
  assert.ok(!result.text.includes("Nothing was changed"));
  assert.equal(dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals").length, 1);
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 1, "only the FIRST sold-out write (menu-1) ran before the second one (menu-2) got blocked");
});
