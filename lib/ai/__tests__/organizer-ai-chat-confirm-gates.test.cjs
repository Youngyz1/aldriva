/**
 * lib/ai/__tests__/organizer-ai-chat-confirm-gates.test.cjs
 *
 * Commit 14a: sendOrganizerMessageAction's chat-order gates (auth,
 * membership, validation, "all" switch, rate limit, THEN persistence/model)
 * and confirmActionProposalAction's confirm-order gates (... terminal/expiry,
 * switch, rate limit, THEN atomic claim). A blocked request must persist
 * nothing and never reach the model/claim; a non-owner must learn nothing
 * about switch/limit state (the existing user-binding/role checks still run
 * first); reject/cancel is never gated by either mechanism.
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

const authModule = require("@/lib/auth");
const entityAuthModule = require("@/lib/entity-auth");
const adminModule = require("@/lib/supabase-admin");

let mockCurrentUser = { id: "user-1", email: "owner@test.com" };
let mockUserRole = "owner";
let mockKillSwitchRows = [];
let mockRpcResponse = { data: { allowed: true, user_count: 1, org_count: 1 }, error: null };
let mockProposalRow = null;
const dbCalls = [];

authModule.getCurrentUser = async () => mockCurrentUser;
entityAuthModule.getEntityRole = async () => mockUserRole;

class FakeQueryBuilder {
  constructor(table) {
    this.table = table;
    this.filters = {};
    this.updatePayload = null;
  }
  select() { return this; }
  eq(col, val) { this.filters[col] = val; this._scope = "org"; return this; }
  is() { this._scope = "global"; return this; }
  order() { return this; }
  limit() { return this; }
  insert(payload) {
    dbCalls.push({ action: "insert", table: this.table, payload });
    this._inserted = { id: `${this.table}-1`, ...payload };
    return this;
  }
  update(payload) {
    this.updatePayload = payload;
    dbCalls.push({ action: "update", table: this.table, payload, filters: this.filters });
    return this;
  }
  async single() {
    if (this.table === "conversations") return { data: this._inserted || { id: "conv-1" }, error: null };
    return { data: this._inserted, error: null };
  }
  async maybeSingle() {
    if (this.table === "organizer_ai_proposals") {
      if (!mockProposalRow) return { data: null, error: null };
      if (this.filters.id && this.filters.id !== mockProposalRow.id) return { data: null, error: null };
      if (this.filters.tenant_id && this.filters.tenant_id !== mockProposalRow.tenant_id) return { data: null, error: null };
      return { data: mockProposalRow, error: null };
    }
    return { data: null, error: null };
  }
  then(resolve, reject) {
    if (this.table === "ai_kill_switches") {
      // mockKillSwitchRows models a GLOBAL switch only in this file's tests -- the org
      // query must see an empty array, or a row with organizer_id: null would be
      // malformed relative to that query (and correctly force "blocked: all").
      const rows = this._scope === "global" ? mockKillSwitchRows : [];
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    }
    if (this.table === "organizer_ai_proposals" && this.updatePayload) {
      if (!mockProposalRow) return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      const matches =
        (!this.filters.id || this.filters.id === mockProposalRow.id) &&
        (!this.filters.tenant_id || this.filters.tenant_id === mockProposalRow.tenant_id) &&
        (!this.filters.status || this.filters.status === mockProposalRow.status);
      if (!matches) return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      Object.assign(mockProposalRow, this.updatePayload);
      return Promise.resolve({ data: [{ id: mockProposalRow.id }], error: null }).then(resolve, reject);
    }
    if (this.table === "messages") {
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
    return Promise.resolve({ data: null, error: null }).then(resolve, reject);
  }
}

const rpcCalls = [];
const fakeAdmin = {
  from: (table) => new FakeQueryBuilder(table),
  rpc: (fnName) => {
    rpcCalls.push(fnName);
    if (fnName === "check_ai_dual_rate_limit") return Promise.resolve(mockRpcResponse);
    return Promise.resolve({ data: null, error: { message: `unmocked rpc: ${fnName}` } });
  },
};
adminModule.createSupabaseAdmin = () => fakeAdmin;

const engineModule = require("@/lib/ai/organizer-assistant-engine");
let engineCallCount = 0;
const originalRunOrganizerAssistantTurn = engineModule.runOrganizerAssistantTurn;
engineModule.runOrganizerAssistantTurn = async (...args) => {
  engineCallCount++;
  return { text: "ok", proposal: null, toolStepsCount: 1 };
};

const { sendOrganizerMessageAction, confirmActionProposalAction, rejectActionProposalAction } = require("@/lib/actions/organizer-ai");
const { t } = require("@/lib/ai/messages");

test.after(() => {
  engineModule.runOrganizerAssistantTurn = originalRunOrganizerAssistantTurn;
});

function resetState() {
  dbCalls.length = 0;
  rpcCalls.length = 0;
  mockCurrentUser = { id: "user-1", email: "owner@test.com" };
  mockUserRole = "owner";
  mockKillSwitchRows = [];
  mockRpcResponse = { data: { allowed: true, user_count: 1, org_count: 1 }, error: null };
  mockProposalRow = null;
  engineCallCount = 0;
}

const ORG_ID = "33333333-3333-3333-3333-333333333333";

// ── Chat: blocked by "all" switch persists nothing, calls no model ─────────

test("sendOrganizerMessageAction: 'all' switch blocks before any persistence or model call", async () => {
  resetState();
  mockKillSwitchRows = [{ organizer_id: null, mode: "all" }];
  const result = await sendOrganizerMessageAction(ORG_ID, "What are our hours?");
  assert.equal(result.ok, false);
  assert.equal(result.error, t("ai_disabled", "en"));
  assert.equal(dbCalls.filter((c) => c.table === "conversations" || c.table === "messages").length, 0);
  assert.equal(engineCallCount, 0, "the model/engine must never be reached once blocked");
  assert.equal(rpcCalls.includes("check_ai_dual_rate_limit"), false, "blocked by the switch -- the limiter RPC must never be called");
});

test("sendOrganizerMessageAction: a rate-limited outcome blocks before any persistence or model call", async () => {
  resetState();
  mockRpcResponse = { data: { allowed: false, user_count: 20, org_count: 5 }, error: null };
  const result = await sendOrganizerMessageAction(ORG_ID, "Hello there");
  assert.equal(result.ok, false);
  assert.equal(result.error, t("ai_rate_limited", "en"));
  assert.equal(dbCalls.filter((c) => c.table === "conversations" || c.table === "messages").length, 0);
  assert.equal(engineCallCount, 0);
});

test("sendOrganizerMessageAction: an unavailable limiter blocks with the disabled text, fail-closed", async () => {
  resetState();
  mockRpcResponse = { data: null, error: { message: "db error" } };
  const result = await sendOrganizerMessageAction(ORG_ID, "Hello there");
  assert.equal(result.ok, false);
  assert.equal(result.error, t("ai_disabled", "en"));
  assert.equal(engineCallCount, 0);
});

test("sendOrganizerMessageAction: proceeds to the model when nothing is blocked", async () => {
  resetState();
  const result = await sendOrganizerMessageAction(ORG_ID, "Hello there");
  assert.equal(result.ok, true);
  assert.equal(engineCallCount, 1);
});

// ── Confirm: blocked makes no claim, proposal stays pending ────────────────

function makeProposal(overrides = {}) {
  return {
    id: "proposal-1",
    tenant_id: ORG_ID,
    user_id: "user-1",
    action_type: "price_change",
    title: "Update Price: Burger",
    status: "pending",
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    parameters: {},
    ...overrides,
  };
}

test("confirmActionProposalAction: 'writes' switch blocks before the atomic claim, proposal stays pending", async () => {
  resetState();
  mockProposalRow = makeProposal();
  mockKillSwitchRows = [{ organizer_id: null, mode: "writes" }];
  const result = await confirmActionProposalAction(ORG_ID, "proposal-1");
  assert.equal(result.ok, false);
  assert.equal(result.error, t("ai_writes_paused", "en"));
  assert.equal(mockProposalRow.status, "pending", "the proposal must remain unclaimed");
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "organizer_ai_proposals" && c.payload.status === "executing").length, 0);
  assert.equal(rpcCalls.includes("check_ai_dual_rate_limit"), false, "blocked by the switch -- the limiter RPC must never be called");
  assert.equal(dbCalls.filter((c) => c.table === "menu_items").length, 0, "a blocked confirm must never reach the price_change executor");
});

test("confirmActionProposalAction: 'all' switch also blocks confirm", async () => {
  resetState();
  mockProposalRow = makeProposal();
  mockKillSwitchRows = [{ organizer_id: null, mode: "all" }];
  const result = await confirmActionProposalAction(ORG_ID, "proposal-1");
  assert.equal(result.ok, false);
  assert.equal(result.error, t("ai_disabled", "en"));
  assert.equal(mockProposalRow.status, "pending");
  assert.equal(rpcCalls.includes("check_ai_dual_rate_limit"), false, "blocked by the switch -- the limiter RPC must never be called");
  assert.equal(dbCalls.filter((c) => c.table === "menu_items").length, 0, "a blocked confirm must never reach the price_change executor");
});

test("confirmActionProposalAction: a rate-limited outcome blocks before the atomic claim", async () => {
  resetState();
  mockProposalRow = makeProposal();
  mockRpcResponse = { data: { allowed: false, user_count: 10, org_count: 5 }, error: null };
  const result = await confirmActionProposalAction(ORG_ID, "proposal-1");
  assert.equal(result.ok, false);
  assert.equal(result.error, t("ai_rate_limited", "en"));
  assert.equal(mockProposalRow.status, "pending");
  assert.equal(dbCalls.filter((c) => c.table === "menu_items").length, 0, "a blocked confirm must never reach the price_change executor");
});

// ── Non-owner learns nothing about switch/limit state ───────────────────────

test("confirmActionProposalAction: a different user's confirm attempt gets the existing user-mismatch text, never kill-switch/rate-limit text, even while blocked", async () => {
  resetState();
  mockProposalRow = makeProposal({ user_id: "someone-else" });
  mockKillSwitchRows = [{ organizer_id: null, mode: "all" }];
  mockRpcResponse = { data: { allowed: false }, error: null };
  const result = await confirmActionProposalAction(ORG_ID, "proposal-1");
  assert.equal(result.ok, false);
  assert.equal(result.error, "This proposal was created by a different user.");
  assert.notEqual(result.error, t("ai_disabled", "en"));
  assert.notEqual(result.error, t("ai_rate_limited", "en"));
  assert.equal(rpcCalls.includes("check_ai_dual_rate_limit"), false, "the user-binding check runs before the limiter -- it must never be called");
  assert.equal(dbCalls.filter((c) => c.table === "menu_items").length, 0, "the executor must never run for a rejected user mismatch");
});

test("confirmActionProposalAction: insufficient role gets the existing role-denial text, never kill-switch text", async () => {
  resetState();
  mockUserRole = "editor"; // below ENTITY_ROLES_MANAGE
  mockProposalRow = makeProposal();
  mockKillSwitchRows = [{ organizer_id: null, mode: "all" }];
  const result = await confirmActionProposalAction(ORG_ID, "proposal-1");
  assert.match(result.error, /Permission denied/);
  assert.notEqual(result.error, t("ai_disabled", "en"));
  assert.equal(rpcCalls.includes("check_ai_dual_rate_limit"), false, "the role check runs before the limiter -- it must never be called");
  assert.equal(dbCalls.filter((c) => c.table === "menu_items").length, 0, "the executor must never run for a rejected role check");
});

// ── Cancel/reject is never gated by either mechanism ────────────────────────

test("rejectActionProposalAction: succeeds while the 'all' switch is active", async () => {
  resetState();
  mockProposalRow = makeProposal();
  mockKillSwitchRows = [{ organizer_id: null, mode: "all" }];
  const result = await rejectActionProposalAction(ORG_ID, "proposal-1");
  assert.equal(result.ok, true);
  assert.equal(mockProposalRow.status, "rejected");
  assert.equal(rpcCalls.includes("check_ai_dual_rate_limit"), false, "cancel/reject must never call the limiter RPC");
});

test("rejectActionProposalAction: succeeds even when the rate limiter reports unavailable", async () => {
  resetState();
  mockProposalRow = makeProposal();
  mockRpcResponse = { data: null, error: { message: "db error" } };
  const result = await rejectActionProposalAction(ORG_ID, "proposal-1");
  assert.equal(result.ok, true);
  assert.equal(mockProposalRow.status, "rejected");
  assert.equal(rpcCalls.includes("check_ai_dual_rate_limit"), false, "cancel/reject must never call the limiter RPC, even though a response was configured");
});
