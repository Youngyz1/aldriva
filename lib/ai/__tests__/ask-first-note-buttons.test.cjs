/**
 * lib/ai/__tests__/ask-first-note-buttons.test.cjs
 *
 * Commit 15d-2: one-tap "Save" / "Don't save" buttons on an ask-first chat
 * message. Buttons send the exact literal text a typed "yes"/"no" reply
 * would send, through the existing sendOrganizerMessageAction -- no new
 * server action, no change to the engine's confirm logic.
 *
 * Covers:
 *   A. Pure unit tests for lib/ai/ask-first-buttons.ts (visibility rule,
 *      EN/FR labels) -- no React involved.
 *   B. Engine-level: AssistantTurnResult.askFirstLocale is set at the same
 *      point step 4c already computes `locale`, for both single and list
 *      detection, EN and FR, and stays undefined on a normal model-path
 *      reply.
 *   C. Action-layer: SendMessageResult.askFirstKind/askFirstLocale are
 *      derived 1:1 from runOrganizerAssistantTurn's refusalReason/
 *      askFirstLocale, and are absent on a normal reply.
 *   D. Source-level assertions on OrganizerAiChat.tsx's wiring (component
 *      rendering tests are not exercised in this repo for this file;
 *      per Gate 2 instructions, source-level assertions stand in): the
 *      double-click guard is checked and set before handleSubmit is ever
 *      called, and the two buttons send literal "yes"/"no".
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

// ── A. Pure unit tests: lib/ai/ask-first-buttons.ts ─────────────────────────

const { shouldShowAskFirstButtons, getAskFirstButtonLabels } = require("@/lib/ai/ask-first-buttons.ts");

test("shouldShowAskFirstButtons: true only when kind is valid, last message, nothing in flight, not yet resolved", () => {
  const base = {
    askFirstKind: "note_ask_first",
    isLastMessage: true,
    isRequestInFlight: false,
    isResolved: false,
  };
  assert.equal(shouldShowAskFirstButtons(base), true);
  assert.equal(shouldShowAskFirstButtons({ ...base, askFirstKind: "note_ask_first_list" }), true);
});

test("shouldShowAskFirstButtons: false when askFirstKind is missing, null, or an unrelated string", () => {
  const base = { isLastMessage: true, isRequestInFlight: false, isResolved: false };
  assert.equal(shouldShowAskFirstButtons({ ...base, askFirstKind: undefined }), false);
  assert.equal(shouldShowAskFirstButtons({ ...base, askFirstKind: null }), false);
  assert.equal(shouldShowAskFirstButtons({ ...base, askFirstKind: "forbidden_action" }), false);
});

test("shouldShowAskFirstButtons: false on a stale (non-last) message, even with a valid kind", () => {
  assert.equal(
    shouldShowAskFirstButtons({
      askFirstKind: "note_ask_first",
      isLastMessage: false,
      isRequestInFlight: false,
      isResolved: false,
    }),
    false
  );
});

test("shouldShowAskFirstButtons: false while a request is in flight", () => {
  assert.equal(
    shouldShowAskFirstButtons({
      askFirstKind: "note_ask_first",
      isLastMessage: true,
      isRequestInFlight: true,
      isResolved: false,
    }),
    false
  );
});

test("shouldShowAskFirstButtons: false once already resolved (clicked once)", () => {
  assert.equal(
    shouldShowAskFirstButtons({
      askFirstKind: "note_ask_first_list",
      isLastMessage: true,
      isRequestInFlight: false,
      isResolved: true,
    }),
    false
  );
});

test("getAskFirstButtonLabels: English labels for 'en', undefined, and null; French only for 'fr'", () => {
  assert.deepEqual(getAskFirstButtonLabels("en"), { save: "Save", dontSave: "Don't save" });
  assert.deepEqual(getAskFirstButtonLabels(undefined), { save: "Save", dontSave: "Don't save" });
  assert.deepEqual(getAskFirstButtonLabels(null), { save: "Save", dontSave: "Don't save" });
  assert.deepEqual(getAskFirstButtonLabels("fr"), {
    save: "Enregistrer",
    dontSave: "Ne pas enregistrer",
  });
});

// ── B. Engine-level: AssistantTurnResult.askFirstLocale ─────────────────────
// Same fake-provider / fake-database harness shape as ask-first-note.test.cjs.

const adminModule = require("@/lib/supabase-admin");

class FakeQueryBuilder {
  constructor(table) {
    this.table = table;
    this.filters = {};
  }
  select() { return this; }
  eq(col, val) { this.filters[col] = val; this._scope = this._scope || "org"; return this; }
  is() { this._scope = "global"; return this; }
  order() { return this; }
  limit() { return this; }
  insert(payload) { this._inserted = { id: `${this.table}-1`, ...payload }; return this; }
  async single() { return { data: this._inserted || null, error: null }; }
  async maybeSingle() { return { data: null, error: null }; }
  then(resolve, reject) {
    if (this.table === "ai_kill_switches") {
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
    return Promise.resolve({ data: null, error: null }).then(resolve, reject);
  }
}
adminModule.createSupabaseAdmin = () => ({ from: (table) => new FakeQueryBuilder(table) });

const { runOrganizerAssistantTurn } = require("@/lib/ai/organizer-assistant-engine");
const organizerToolsModule = require("@/lib/ai/organizer-tools");
const tenantProviderModule = require("@/lib/ai/tenant-provider");

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;

const TENANT_ID = "55555555-5555-5555-5555-555555555555";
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

function resetState() {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
}

test.after(() => {
  organizerToolsModule.loadOrganizerCapabilities = originalLoadOrganizerCapabilities;
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
});

function fakeProvider() {
  return { toolCall: async () => ({ text: "Understood.", toolCalls: [] }), generateText: async () => ({ text: "unused" }) };
}

test("engine: askFirstLocale is 'en' for a single English ask-first detection", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => fakeProvider();

  const result = await runOrganizerAssistantTurn("we close on Sundays", [], BASE_CTX);

  assert.equal(result.refusalReason, "note_ask_first");
  assert.equal(result.askFirstLocale, "en");
});

test("engine: askFirstLocale is 'en' for an English ask-first LIST detection", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => fakeProvider();

  const result = await runOrganizerAssistantTurn(
    "parking is behind the building; our wifi password is on the receipt",
    [],
    BASE_CTX
  );

  assert.equal(result.refusalReason, "note_ask_first_list");
  assert.equal(result.askFirstLocale, "en");
});

test("engine: askFirstLocale is 'fr' for a single French ask-first detection", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => fakeProvider();

  const result = await runOrganizerAssistantTurn("nous fermons le dimanche", [], BASE_CTX);

  assert.equal(result.refusalReason, "note_ask_first");
  assert.equal(result.askFirstLocale, "fr");
});

test("engine: askFirstLocale is 'fr' for a French ask-first LIST detection", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => fakeProvider();

  const result = await runOrganizerAssistantTurn(
    "Le parking est derrière le bâtiment. Le wifi est gratuit.",
    [],
    BASE_CTX
  );

  assert.equal(result.refusalReason, "note_ask_first_list");
  assert.equal(result.askFirstLocale, "fr");
});

test("engine: askFirstLocale is undefined when the message falls through to the model (not an ask-first reply)", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "Understood.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn('the owner said "no dogs" at the door', [], BASE_CTX);

  assert.equal(providerCalled, true);
  assert.notEqual(result.refusalReason, "note_ask_first");
  assert.equal(result.askFirstLocale, undefined);
});

// ── C. Action-layer: SendMessageResult.askFirstKind/askFirstLocale ─────────
// Same mocking shape as ask-first-note-fix-action.test.cjs (mocks
// runOrganizerAssistantTurn directly; sendOrganizerMessageAction is
// re-required fresh so it picks up the mocks).

const authModule = require("@/lib/auth");
const entityAuthModule = require("@/lib/entity-auth");
const engineModule = require("@/lib/ai/organizer-assistant-engine");
const killSwitchModule = require("@/lib/ai/kill-switch");
const rateLimitModule = require("@/lib/ai/ai-rate-limit");
const localeModule = require("@/lib/ai/locale");
const messagesModule = require("@/lib/ai/messages");

const originalGetCurrentUser = authModule.getCurrentUser;
const originalGetEntityRole = entityAuthModule.getEntityRole;
const originalCreateSupabaseAdmin = adminModule.createSupabaseAdmin;
const originalRun = engineModule.runOrganizerAssistantTurn;
const originalGetKillSwitchState = killSwitchModule.getKillSwitchState;
const originalCheckChatRateLimit = rateLimitModule.checkChatRateLimit;
const originalResolveAiLocale = localeModule.resolveAiLocale;
const originalT = messagesModule.t;

test.after(() => {
  authModule.getCurrentUser = originalGetCurrentUser;
  entityAuthModule.getEntityRole = originalGetEntityRole;
  adminModule.createSupabaseAdmin = originalCreateSupabaseAdmin;
  engineModule.runOrganizerAssistantTurn = originalRun;
  killSwitchModule.getKillSwitchState = originalGetKillSwitchState;
  rateLimitModule.checkChatRateLimit = originalCheckChatRateLimit;
  localeModule.resolveAiLocale = originalResolveAiLocale;
  messagesModule.t = originalT;
});

function makeActionAdmin() {
  class QB {
    constructor(table) { this.table = table; this._filters = {}; }
    select() { return this; }
    eq() { return this; }
    order() { return this; }
    limit() { return this; }
    insert(payload) { this._inserted = Array.isArray(payload) ? payload[0] : payload; return this; }
    single() {
      if (this.table === "conversations") return Promise.resolve({ data: { id: "conv-1" }, error: null });
      return Promise.resolve({ data: this._inserted ? { id: "msg-1", ...this._inserted } : null, error: null });
    }
    then(resolve, reject) {
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
  }
  return { from: (table) => new QB(table) };
}

function freshSendOrganizerMessageAction() {
  const actionPath = path.join(ROOT, "lib", "actions", "organizer-ai.ts");
  delete require.cache[require.resolve(actionPath)];
  return require(actionPath).sendOrganizerMessageAction;
}

function mockCommonActionDeps() {
  authModule.getCurrentUser = async () => ({ id: "user-1" });
  entityAuthModule.getEntityRole = async () => "owner";
  adminModule.createSupabaseAdmin = () => makeActionAdmin();
  killSwitchModule.getKillSwitchState = async () => ({ blocked: false });
  rateLimitModule.checkChatRateLimit = async () => ({ allowed: true });
  localeModule.resolveAiLocale = async () => "en";
  messagesModule.t = (key) => key;
}

test("action: askFirstKind/askFirstLocale are exposed when the engine returns a single ask-first reply", async () => {
  mockCommonActionDeps();
  engineModule.runOrganizerAssistantTurn = async () => ({
    text: "I noticed you mentioned: \"we close on Sundays\". Want me to save that as a note?",
    proposal: null,
    toolStepsCount: 0,
    refusalReason: "note_ask_first",
    askFirstLocale: "en",
  });

  const sendOrganizerMessageAction = freshSendOrganizerMessageAction();
  const result = await sendOrganizerMessageAction("org-1", "we close on Sundays", "conv-existing");

  assert.equal(result.ok, true);
  assert.equal(result.askFirstKind, "note_ask_first");
  assert.equal(result.askFirstLocale, "en");
});

test("action: askFirstKind is 'note_ask_first_list' and askFirstLocale is 'fr' for a French list reply", async () => {
  mockCommonActionDeps();
  engineModule.runOrganizerAssistantTurn = async () => ({
    text: "list text",
    proposal: null,
    toolStepsCount: 0,
    refusalReason: "note_ask_first_list",
    askFirstLocale: "fr",
  });

  const sendOrganizerMessageAction = freshSendOrganizerMessageAction();
  const result = await sendOrganizerMessageAction("org-1", "Le parking est derrière le bâtiment. Le wifi est gratuit.", "conv-existing");

  assert.equal(result.ok, true);
  assert.equal(result.askFirstKind, "note_ask_first_list");
  assert.equal(result.askFirstLocale, "fr");
});

test("action: askFirstKind is absent on a normal (non-ask-first) reply", async () => {
  mockCommonActionDeps();
  engineModule.runOrganizerAssistantTurn = async () => ({
    text: "Here is your summary.",
    proposal: null,
    toolStepsCount: 1,
  });

  const sendOrganizerMessageAction = freshSendOrganizerMessageAction();
  const result = await sendOrganizerMessageAction("org-1", "give me a summary", "conv-existing");

  assert.equal(result.ok, true);
  assert.equal(result.askFirstKind, undefined);
  assert.equal(result.askFirstLocale, undefined);
});

// ── D. Source-level assertions: components/dashboard/ai/OrganizerAiChat.tsx
//      (full component-render harness is not exercised for this file; the
//      Gate 2 instructions permit source-level assertions as the fallback) ─

const CHAT_SOURCE = fs.readFileSync(
  path.join(ROOT, "components", "dashboard", "ai", "OrganizerAiChat.tsx"),
  "utf8"
);

test("OrganizerAiChat.tsx: imports shouldShowAskFirstButtons/getAskFirstButtonLabels from lib/ai/ask-first-buttons", () => {
  assert.match(CHAT_SOURCE, /from\s+"@\/lib\/ai\/ask-first-buttons"/);
  assert.match(CHAT_SOURCE, /shouldShowAskFirstButtons/);
  assert.match(CHAT_SOURCE, /getAskFirstButtonLabels/);
});

test("OrganizerAiChat.tsx: handleAskFirstReply checks and sets the resolved-ids ref BEFORE calling handleSubmit (double-click guard)", () => {
  const fnMatch = CHAT_SOURCE.match(
    /const handleAskFirstReply = \(messageId: string, reply: "yes" \| "no"\) => \{([\s\S]*?)\n  \};/
  );
  assert.ok(fnMatch, "handleAskFirstReply must exist with the expected signature");
  const body = fnMatch[1];

  const guardIdx = body.indexOf("resolvedAskFirstIdsRef.current.has(messageId)");
  const addIdx = body.indexOf("resolvedAskFirstIdsRef.current.add(messageId)");
  const submitIdx = body.indexOf("handleSubmit(reply)");

  assert.ok(guardIdx !== -1, "must check the ref before doing anything else");
  assert.ok(addIdx !== -1, "must mark the id resolved in the ref");
  assert.ok(submitIdx !== -1, "must call handleSubmit with the literal reply");
  assert.ok(guardIdx < addIdx, "the guard check must come before marking resolved");
  assert.ok(addIdx < submitIdx, "the id must be marked resolved before handleSubmit is ever called");
});

test("OrganizerAiChat.tsx: the Save button sends literal \"yes\" and the Don't-save button sends literal \"no\"", () => {
  assert.match(CHAT_SOURCE, /handleAskFirstReply\(m\.id,\s*"yes"\)/);
  assert.match(CHAT_SOURCE, /handleAskFirstReply\(m\.id,\s*"no"\)/);
});

test("OrganizerAiChat.tsx: button visibility is computed from the last-message index, loading, and the resolved-ids state (not a message prop mutation)", () => {
  const callMatch = CHAT_SOURCE.match(/shouldShowAskFirstButtons\(\{([\s\S]*?)\}\)/);
  assert.ok(callMatch, "shouldShowAskFirstButtons must be called in the render");
  const args = callMatch[1];
  assert.match(args, /askFirstKind:\s*m\.askFirstKind/);
  assert.match(args, /isLastMessage:\s*idx === messages\.length - 1/);
  assert.match(args, /isRequestInFlight:\s*loading/);
  assert.match(args, /isResolved:\s*resolvedAskFirstIds\.has\(m\.id\)/);
});

test("OrganizerAiChat.tsx: labels are derived via getAskFirstButtonLabels(m.askFirstLocale), not hardcoded per-locale branches inline", () => {
  assert.match(CHAT_SOURCE, /getAskFirstButtonLabels\(m\.askFirstLocale\)/);
});
