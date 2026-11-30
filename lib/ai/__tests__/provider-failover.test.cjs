/**
 * lib/ai/__tests__/provider-failover.test.cjs
 *
 * Commit 16d: automatic provider failover. When the primary provider's
 * attempt fails with a classified 402, 429, or timeout, the engine
 * retries the SAME turn ONCE on the other configured provider -- only
 * when failover is not disabled, the error actually classifies as one of
 * those three, the other provider's API key is configured, and NOTHING
 * already changed this attempt (no retry risks double-executing a tool
 * call). Never retries any other error, never loops past one retry.
 *
 * Covers:
 *   A. Failover fires on 402, 429, and timeout, when the fallback key is
 *      configured.
 *   B. No failover on other (unclassified) errors.
 *   C. No failover when the fallback provider's key is missing.
 *   D. Fallback also failing returns the existing busy/generic message,
 *      providerUsed stays null.
 *   E. At most one retry -- exactly 2 total provider attempts, never more.
 *   F. The config switch (AI_PROVIDER_FAILOVER_DISABLED) disables failover
 *      entirely, even when otherwise eligible.
 *   G. Action-layer: the stored message's metadata carries provider_used.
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
const providerFactoryModule = require("@/lib/ai/provider-factory");

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;
const originalGetAIProvider = providerFactoryModule.getAIProvider;
const originalGeminiKey = process.env.GEMINI_API_KEY;
const originalOpenRouterKey = process.env.OPENROUTER_API_KEY;
const originalFailoverDisabled = process.env.AI_PROVIDER_FAILOVER_DISABLED;

const TENANT_ID = "16161616-1616-1616-1616-161616161616";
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

function resetEnv() {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  delete process.env.AI_PROVIDER_FAILOVER_DISABLED;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
}

test.after(() => {
  organizerToolsModule.loadOrganizerCapabilities = originalLoadOrganizerCapabilities;
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
  providerFactoryModule.getAIProvider = originalGetAIProvider;
  if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalGeminiKey;
  if (originalOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalOpenRouterKey;
  if (originalFailoverDisabled === undefined) delete process.env.AI_PROVIDER_FAILOVER_DISABLED;
  else process.env.AI_PROVIDER_FAILOVER_DISABLED = originalFailoverDisabled;
});

function fakePrimaryProvider(id, message) {
  let callCount = 0;
  return {
    provider: {
      id,
      name: id,
      toolCall: async () => {
        callCount++;
        throw new Error(message);
      },
      generateText: async () => ({ text: "unused" }),
    },
    callCount: () => callCount,
  };
}

function fakeSucceedingProvider(id) {
  let callCount = 0;
  return {
    provider: {
      id,
      name: id,
      toolCall: async () => {
        callCount++;
        return { text: `Reply from ${id}.`, toolCalls: [] };
      },
      generateText: async () => ({ text: "unused" }),
    },
    callCount: () => callCount,
  };
}

// ── A. Failover fires on 402, 429, timeout ──────────────────────────────

for (const [label, message] of [
  ["402", "OpenRouter API responded with status 402: insufficient credits"],
  ["429", "OpenRouter API responded with status 429: rate limited"],
  ["timeout", "OpenRouter provider error: Request timed out after 15000ms"],
]) {
  test(`failover: a classified ${label} on the primary retries once on the fallback, which succeeds`, async () => {
    resetEnv();
    process.env.OPENROUTER_API_KEY = "fallback-key-present";
    const primary = fakePrimaryProvider("gemini", message);
    const fallback = fakeSucceedingProvider("openrouter");
    tenantProviderModule.getTenantAIProvider = async () => primary.provider;
    providerFactoryModule.getAIProvider = (id) => {
      assert.equal(id, "openrouter", "must request the OTHER provider, never the one that just failed");
      return fallback.provider;
    };

    const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

    assert.equal(result.text, "Reply from openrouter.");
    assert.equal(result.providerUsed, "fallback");
    assert.equal(primary.callCount(), 1, "the primary must be called exactly once");
    assert.equal(fallback.callCount(), 1, "the fallback must be called exactly once");
  });
}

// ── B. No failover on other errors ──────────────────────────────────────

test("failover: an unclassified (network) error never triggers failover, even with the fallback key configured", async () => {
  resetEnv();
  process.env.OPENROUTER_API_KEY = "fallback-key-present";
  const primary = fakePrimaryProvider("gemini", "ECONNRESET: provider request failed");
  let fallbackConstructed = false;
  tenantProviderModule.getTenantAIProvider = async () => primary.provider;
  providerFactoryModule.getAIProvider = () => {
    fallbackConstructed = true;
    return fakeSucceedingProvider("openrouter").provider;
  };

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(fallbackConstructed, false, "an unclassified error must never attempt the fallback");
  assert.equal(result.providerUsed, null);
  assert.equal(result.providerErrorCode, "other");
  assert.equal(result.text, "I ran into a problem reaching the assistant just now. Please try again in a moment.");
});

// ── C. No failover when the fallback key is missing ─────────────────────

test("failover: a classified 402 does not fail over when the OTHER provider's key is not configured", async () => {
  resetEnv();
  // Deliberately leave OPENROUTER_API_KEY unset.
  const primary = fakePrimaryProvider("gemini", "Gemini API responded with status 402: insufficient credits");
  let fallbackConstructed = false;
  tenantProviderModule.getTenantAIProvider = async () => primary.provider;
  providerFactoryModule.getAIProvider = () => {
    fallbackConstructed = true;
    return fakeSucceedingProvider("openrouter").provider;
  };

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(fallbackConstructed, false, "must never attempt a provider whose key is not configured");
  assert.equal(result.providerUsed, null);
  assert.equal(result.providerErrorCode, "http_402");
  assert.equal(result.text, "The assistant is busy right now. Please try again in a minute.");
});

// ── D. Fallback also fails -> existing busy message, providerUsed null ──

test("failover: when the fallback ALSO fails, the existing busy message is returned and providerUsed stays null", async () => {
  resetEnv();
  process.env.OPENROUTER_API_KEY = "fallback-key-present";
  const primary = fakePrimaryProvider("gemini", "Gemini API responded with status 429: rate limited");
  const fallback = fakePrimaryProvider("openrouter", "OpenRouter API responded with status 429: rate limited");
  tenantProviderModule.getTenantAIProvider = async () => primary.provider;
  providerFactoryModule.getAIProvider = () => fallback.provider;

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(result.providerUsed, null);
  assert.equal(result.text, "The assistant is busy right now. Please try again in a minute.");
  assert.equal(primary.callCount(), 1);
  assert.equal(fallback.callCount(), 1);
});

// ── E. At most one retry -- never more than 2 total provider attempts ───

test("failover: exactly 2 total provider attempts occur, never a loop", async () => {
  resetEnv();
  process.env.OPENROUTER_API_KEY = "fallback-key-present";
  const primary = fakePrimaryProvider("gemini", "Gemini API responded with status 402: insufficient credits");
  const fallback = fakePrimaryProvider("openrouter", "OpenRouter API responded with status 402: insufficient credits");
  tenantProviderModule.getTenantAIProvider = async () => primary.provider;
  providerFactoryModule.getAIProvider = () => fallback.provider;

  await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(primary.callCount() + fallback.callCount(), 2, "must be exactly 2 total provider calls (1 primary + 1 fallback), never more");
});

// ── F. Config switch disables failover entirely ──────────────────────────

test("failover: AI_PROVIDER_FAILOVER_DISABLED=true disables failover even when otherwise eligible", async () => {
  resetEnv();
  process.env.AI_PROVIDER_FAILOVER_DISABLED = "true";
  process.env.OPENROUTER_API_KEY = "fallback-key-present";
  const primary = fakePrimaryProvider("gemini", "Gemini API responded with status 402: insufficient credits");
  let fallbackConstructed = false;
  tenantProviderModule.getTenantAIProvider = async () => primary.provider;
  providerFactoryModule.getAIProvider = () => {
    fallbackConstructed = true;
    return fakeSucceedingProvider("openrouter").provider;
  };

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(fallbackConstructed, false, "the config switch must prevent any fallback attempt");
  assert.equal(result.providerUsed, null);
  assert.equal(result.text, "The assistant is busy right now. Please try again in a minute.");
});

test("failover: providerUsed is 'primary' on an ordinary successful turn (no error at all)", async () => {
  resetEnv();
  const primary = fakeSucceedingProvider("gemini");
  tenantProviderModule.getTenantAIProvider = async () => primary.provider;

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(result.providerUsed, "primary");
  assert.equal(result.text, "Reply from gemini.");
});

// ── G. Action-layer: stored metadata carries provider_used ──────────────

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

test("action: stored message metadata carries provider_used = 'fallback'", async () => {
  const inserts = [];
  mockCommonActionDeps(makeActionAdmin(inserts));
  engineModule.runOrganizerAssistantTurn = async () => ({
    text: "Reply from openrouter.",
    proposal: null,
    toolStepsCount: 1,
    providerUsed: "fallback",
  });

  const sendOrganizerMessageAction = freshSendOrganizerMessageAction();
  await sendOrganizerMessageAction("org-1", "What's our revenue?", "conv-existing");

  const messageInsert = inserts.find((i) => i.sender_type === "ai");
  assert.ok(messageInsert, "an outbound AI message must have been inserted");
  assert.equal(messageInsert.metadata.provider_used, "fallback");
});

test("action: provider_used is stored as null when the engine result never set it", async () => {
  const inserts = [];
  mockCommonActionDeps(makeActionAdmin(inserts));
  engineModule.runOrganizerAssistantTurn = async () => ({
    text: "Hi there!",
    proposal: null,
    toolStepsCount: 0,
    refusalReason: "greeting",
  });

  const sendOrganizerMessageAction = freshSendOrganizerMessageAction();
  await sendOrganizerMessageAction("org-1", "hello", "conv-existing");

  const messageInsert = inserts.find((i) => i.sender_type === "ai");
  assert.equal(messageInsert.metadata.provider_used, null);
});
