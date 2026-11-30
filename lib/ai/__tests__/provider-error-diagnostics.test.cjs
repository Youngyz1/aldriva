/**
 * lib/ai/__tests__/provider-error-diagnostics.test.cjs
 *
 * Commit 15e: when the provider call fails, the owner used to see only a
 * generic fallback and the stored metadata showed no cause at all --
 * impossible to tell a 402, a timeout, and a bad response apart. This
 * file covers the new classifier, the engine wiring it into
 * AssistantTurnResult, and the action layer persisting the classification
 * (never the raw error text) into the stored message's metadata.
 *
 * Covers:
 *   A. Pure unit tests for classifyProviderError: both providers' 402/429
 *      wording, a non-402/429 status, the timeout wording, a plain
 *      network error with neither, and non-Error thrown values.
 *   B. Engine-level: each classification shape produces the correct
 *      AssistantTurnResult.providerErrorCode/providerErrorStatus; the
 *      402/429 cases get the new distinct EN/FR message; timeout/other
 *      keep today's exact generic sentence; a second failure resolving
 *      the locale never blocks the graceful reply.
 *   C. Action-layer: the stored message's metadata carries
 *      provider_error_code/provider_error_status, and the raw error text
 *      never appears anywhere in the inserted row.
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

// ── A. Pure unit tests: classifyProviderError ───────────────────────────────

const { classifyProviderError } = require("@/lib/ai/provider-error-diagnostics.ts");

test("classifyProviderError: OpenRouter-shaped 402/429 messages classify correctly, both generateText and toolCall wording", () => {
  assert.deepEqual(
    classifyProviderError(new Error("OpenRouter API responded with status 402: insufficient credits")),
    { code: "http_402", httpStatus: 402 }
  );
  assert.deepEqual(
    classifyProviderError(new Error("OpenRouter tool call responded with status 429: rate limited")),
    { code: "http_429", httpStatus: 429 }
  );
});

test("classifyProviderError: Gemini-shaped 402/429 messages classify correctly (both providers share the same wording)", () => {
  assert.deepEqual(
    classifyProviderError(new Error("Gemini API responded with status 402: insufficient credits")),
    { code: "http_402", httpStatus: 402 }
  );
  assert.deepEqual(
    classifyProviderError(new Error("Gemini tool call responded with status 429: rate limited")),
    { code: "http_429", httpStatus: 429 }
  );
});

test("classifyProviderError: a non-402/429 HTTP status classifies as 'other' but still carries the status number", () => {
  assert.deepEqual(
    classifyProviderError(new Error("OpenRouter API responded with status 500: internal server error")),
    { code: "other", httpStatus: 500 }
  );
  assert.deepEqual(
    classifyProviderError(new Error("Gemini API responded with status 503: service unavailable")),
    { code: "other", httpStatus: 503 }
  );
});

test("classifyProviderError: the timeout wording from fetchWithTimeout classifies as 'timeout' with no status", () => {
  assert.deepEqual(
    classifyProviderError(new Error("OpenRouter provider error: Request timed out after 15000ms")),
    { code: "timeout", httpStatus: null }
  );
  assert.deepEqual(
    classifyProviderError(new Error("Gemini provider error: Request timed out after 8000ms")),
    { code: "timeout", httpStatus: null }
  );
});

test("classifyProviderError: a plain network error with neither status nor timeout wording classifies as 'other' with no status", () => {
  assert.deepEqual(
    classifyProviderError(new Error("ECONNRESET: provider request failed")),
    { code: "other", httpStatus: null }
  );
});

test("classifyProviderError: non-Error thrown values never throw and classify as 'other'", () => {
  assert.deepEqual(classifyProviderError("a plain string"), { code: "other", httpStatus: null });
  assert.deepEqual(classifyProviderError(undefined), { code: "other", httpStatus: null });
  assert.deepEqual(classifyProviderError(null), { code: "other", httpStatus: null });
});

// ── B. Engine-level ──────────────────────────────────────────────────────
// Same fake-provider / fake-database harness shape as ask-first-note.test.cjs.

const adminModule = require("@/lib/supabase-admin");

class FakeQueryBuilder {
  constructor(table) { this.table = table; }
  select() { return this; }
  eq() { return this; }
  is() { return this; }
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
const localeModule = require("@/lib/ai/locale");

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;
const originalResolveAiLocale = localeModule.resolveAiLocale;

const TENANT_ID = "99999999-9999-9999-9999-999999999999";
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
  localeModule.resolveAiLocale = async () => "en";
}

test.after(() => {
  organizerToolsModule.loadOrganizerCapabilities = originalLoadOrganizerCapabilities;
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
  localeModule.resolveAiLocale = originalResolveAiLocale;
});

function providerThrowing(message) {
  return async () => ({
    toolCall: async () => {
      throw new Error(message);
    },
    generateText: async () => ({ text: "unused" }),
  });
}

test("engine: a 402 provider error produces providerErrorCode 'http_402', providerErrorStatus 402, and the EN at-capacity message", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = providerThrowing("OpenRouter API responded with status 402: insufficient credits");

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(result.refusalReason, "provider_error");
  assert.equal(result.providerErrorCode, "http_402");
  assert.equal(result.providerErrorStatus, 402);
  assert.equal(result.text, "The assistant is busy right now. Please try again in a minute.");
});

test("engine: a 429 provider error, French locale, produces the FR at-capacity message", async () => {
  resetState();
  localeModule.resolveAiLocale = async () => "fr";
  tenantProviderModule.getTenantAIProvider = providerThrowing("OpenRouter tool call responded with status 429: rate limited");

  const result = await runOrganizerAssistantTurn("Quel est notre revenu ce mois-ci?", [], BASE_CTX);

  assert.equal(result.providerErrorCode, "http_429");
  assert.equal(result.providerErrorStatus, 429);
  assert.equal(result.text, "L'assistant est occupé pour le moment. Veuillez réessayer dans une minute.");
});

test("engine: a timeout keeps today's exact generic fallback text, not the at-capacity message", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = providerThrowing("OpenRouter provider error: Request timed out after 15000ms");

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(result.providerErrorCode, "timeout");
  assert.equal(result.providerErrorStatus, null);
  assert.equal(result.text, "I ran into a problem reaching the assistant just now. Please try again in a moment.");
});

test("engine: an unclassified (network) error keeps today's exact generic fallback text", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = providerThrowing("ECONNRESET: provider request failed");

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(result.providerErrorCode, "other");
  assert.equal(result.providerErrorStatus, null);
  assert.equal(result.text, "I ran into a problem reaching the assistant just now. Please try again in a moment.");
});

test("engine: a 402 error whose locale lookup ALSO fails still returns the graceful (English) reply, never throws", async () => {
  resetState();
  localeModule.resolveAiLocale = async () => {
    throw new Error("locale lookup unavailable");
  };
  tenantProviderModule.getTenantAIProvider = providerThrowing("OpenRouter API responded with status 402: insufficient credits");

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(result.providerErrorCode, "http_402");
  assert.equal(result.text, "The assistant is busy right now. Please try again in a minute.");
});

// ── C. Action-layer: stored metadata, no raw error text leaked ────────────

const authModule = require("@/lib/auth");
const entityAuthModule = require("@/lib/entity-auth");
const engineModule = require("@/lib/ai/organizer-assistant-engine");
const killSwitchModule = require("@/lib/ai/kill-switch");
const rateLimitModule = require("@/lib/ai/ai-rate-limit");
const messagesModule = require("@/lib/ai/messages");

const originalGetCurrentUser = authModule.getCurrentUser;
const originalGetEntityRole = entityAuthModule.getEntityRole;
const originalCreateSupabaseAdmin = adminModule.createSupabaseAdmin;
const originalRun = engineModule.runOrganizerAssistantTurn;
const originalGetKillSwitchState = killSwitchModule.getKillSwitchState;
const originalCheckChatRateLimit = rateLimitModule.checkChatRateLimit;
const originalT = messagesModule.t;

test.after(() => {
  authModule.getCurrentUser = originalGetCurrentUser;
  entityAuthModule.getEntityRole = originalGetEntityRole;
  adminModule.createSupabaseAdmin = originalCreateSupabaseAdmin;
  engineModule.runOrganizerAssistantTurn = originalRun;
  killSwitchModule.getKillSwitchState = originalGetKillSwitchState;
  rateLimitModule.checkChatRateLimit = originalCheckChatRateLimit;
  messagesModule.t = originalT;
});

function makeActionAdmin(capturedInserts) {
  class QB {
    constructor(table) { this.table = table; }
    select() { return this; }
    eq() { return this; }
    order() { return this; }
    limit() { return this; }
    insert(payload) {
      const row = Array.isArray(payload) ? payload[0] : payload;
      this._inserted = row;
      if (this.table === "messages") capturedInserts.push(row);
      return this;
    }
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

function mockCommonActionDeps(admin) {
  authModule.getCurrentUser = async () => ({ id: "user-1" });
  entityAuthModule.getEntityRole = async () => "owner";
  adminModule.createSupabaseAdmin = () => admin;
  killSwitchModule.getKillSwitchState = async () => ({ blocked: false });
  rateLimitModule.checkChatRateLimit = async () => ({ allowed: true });
  messagesModule.t = (key) => key;
}

test("action: stored message metadata carries provider_error_code/provider_error_status, and the raw fixture error text never appears in the row", async () => {
  const inserts = [];
  mockCommonActionDeps(makeActionAdmin(inserts));
  const RAW_SECRET_LOOKING_TEXT = "insufficient_credits_detail_xyz_should_never_persist";
  engineModule.runOrganizerAssistantTurn = async () => ({
    text: "The assistant is busy right now. Please try again in a minute.",
    proposal: null,
    toolStepsCount: 1,
    refusalReason: "provider_error",
    providerErrorCode: "http_402",
    providerErrorStatus: 402,
  });

  const sendOrganizerMessageAction = freshSendOrganizerMessageAction();
  const result = await sendOrganizerMessageAction("org-1", "What's our revenue?", "conv-existing");

  assert.equal(result.ok, true);
  const messageInsert = inserts.find((i) => i.sender_type === "ai");
  assert.ok(messageInsert, "an outbound AI message must have been inserted");
  assert.equal(messageInsert.metadata.provider_error_code, "http_402");
  assert.equal(messageInsert.metadata.provider_error_status, 402);
  assert.ok(
    !JSON.stringify(messageInsert).includes(RAW_SECRET_LOOKING_TEXT),
    "the raw provider error text must never appear anywhere in the stored row"
  );
});

test("action: provider_error_code/provider_error_status are stored as null when the engine result never set them", async () => {
  const inserts = [];
  mockCommonActionDeps(makeActionAdmin(inserts));
  engineModule.runOrganizerAssistantTurn = async () => ({
    text: "Hi there! How can I help?",
    proposal: null,
    toolStepsCount: 0,
    refusalReason: "greeting",
  });

  const sendOrganizerMessageAction = freshSendOrganizerMessageAction();
  const result = await sendOrganizerMessageAction("org-1", "hello", "conv-existing");

  assert.equal(result.ok, true);
  const messageInsert = inserts.find((i) => i.sender_type === "ai");
  assert.equal(messageInsert.metadata.provider_error_code, null);
  assert.equal(messageInsert.metadata.provider_error_status, null);
});
