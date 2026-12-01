/**
 * lib/ai/__tests__/provider-failover-5xx.test.cjs
 *
 * Commit 16e: 5xx classification and failover.
 *   - classifyProviderError: 500-599 classify as "http_5xx" with httpStatus kept.
 *   - 400/401/403/404 still classify as "other" with httpStatus kept and are never retried.
 *   - 500/502/503/504 are failover-eligible and retry once on the fallback provider.
 *   - At most one retry (2 total provider attempts) when both primary and fallback fail.
 *   - Owner message for http_5xx uses ai_at_capacity (EN/FR).
 *   - Action-layer: stored message metadata carries provider_used = "fallback" on a 503 primary failure.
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

const { classifyProviderError } = require("@/lib/ai/provider-error-diagnostics");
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

function fakeFailingProvider(id, message) {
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

// ── A. Classification & failover eligibility for 500/502/503/504 ─────────

for (const status of [500, 502, 503, 504]) {
  test(`classifyProviderError: ${status} classifies as 'http_5xx' and keeps httpStatus`, () => {
    assert.deepEqual(
      classifyProviderError(new Error(`OpenRouter API responded with status ${status}: server error`)),
      { code: "http_5xx", httpStatus: status }
    );
  });

  test(`failover: ${status} on the primary retries once on the fallback, which succeeds`, async () => {
    resetEnv();
    process.env.OPENROUTER_API_KEY = "fallback-key-present";
    const primary = fakeFailingProvider("gemini", `Gemini API responded with status ${status}: upstream failure`);
    const fallback = fakeSucceedingProvider("openrouter");
    tenantProviderModule.getTenantAIProvider = async () => primary.provider;
    providerFactoryModule.getAIProvider = (id) => {
      assert.equal(id, "openrouter");
      return fallback.provider;
    };

    const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

    assert.equal(result.text, "Reply from openrouter.");
    assert.equal(result.providerUsed, "fallback");
    assert.equal(primary.callCount(), 1);
    assert.equal(fallback.callCount(), 1);
  });
}

// ── B. 400/401/403/404 stay 'other' and are NOT retried ──────────────────

for (const status of [400, 401, 403, 404]) {
  test(`classifyProviderError: ${status} classifies as 'other' and keeps httpStatus`, () => {
    assert.deepEqual(
      classifyProviderError(new Error(`Gemini API responded with status ${status}: client error`)),
      { code: "other", httpStatus: status }
    );
  });

  test(`failover: ${status} is NOT retried even with fallback key configured`, async () => {
    resetEnv();
    process.env.OPENROUTER_API_KEY = "fallback-key-present";
    const primary = fakeFailingProvider("gemini", `Gemini API responded with status ${status}: client error`);
    let fallbackConstructed = false;
    tenantProviderModule.getTenantAIProvider = async () => primary.provider;
    providerFactoryModule.getAIProvider = () => {
      fallbackConstructed = true;
      return fakeSucceedingProvider("openrouter").provider;
    };

    const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

    assert.equal(fallbackConstructed, false);
    assert.equal(primary.callCount(), 1);
    assert.equal(result.providerUsed, null);
    assert.equal(result.providerErrorCode, "other");
    assert.equal(result.providerErrorStatus, status);
    assert.equal(result.text, "I ran into a problem reaching the assistant just now. Please try again in a moment.");
  });
}

// ── C. At most one retry & owner busy message (EN/FR) on http_5xx ────────

test("failover: 5xx primary + 5xx fallback makes exactly 2 attempts and returns EN busy message", async () => {
  resetEnv();
  process.env.OPENROUTER_API_KEY = "fallback-key-present";
  const primary = fakeFailingProvider("gemini", "Gemini API responded with status 503: service unavailable");
  const fallback = fakeFailingProvider("openrouter", "OpenRouter API responded with status 502: bad gateway");
  tenantProviderModule.getTenantAIProvider = async () => primary.provider;
  providerFactoryModule.getAIProvider = () => fallback.provider;

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(primary.callCount() + fallback.callCount(), 2);
  assert.equal(result.providerUsed, null);
  assert.equal(result.providerErrorCode, "http_5xx");
  assert.equal(result.providerErrorStatus, 502);
  assert.equal(result.text, "The assistant is busy right now. Please try again in a minute.");
});

test("failover: 5xx with French owner message returns FR busy message", async () => {
  resetEnv();
  const primary = fakeFailingProvider("gemini", "Gemini API responded with status 503: service unavailable");
  tenantProviderModule.getTenantAIProvider = async () => primary.provider;

  const result = await runOrganizerAssistantTurn("Quel est notre chiffre d'affaires ce mois-ci ?", [], BASE_CTX);

  assert.equal(result.providerUsed, null);
  assert.equal(result.providerErrorCode, "http_5xx");
  assert.equal(result.providerErrorStatus, 503);
  assert.equal(result.text, "L'assistant est occupé pour le moment. Veuillez réessayer dans une minute.");
});

// ── D. Action-layer: stored metadata carries provider_used = 'fallback' on 503 ─

const authModule = require("@/lib/auth");
const entityAuthModule = require("@/lib/entity-auth");
const killSwitchModule = require("@/lib/ai/kill-switch");
const rateLimitModule = require("@/lib/ai/ai-rate-limit");
const messagesModule = require("@/lib/ai/messages");

const originalGetCurrentUser = authModule.getCurrentUser;
const originalGetEntityRole = entityAuthModule.getEntityRole;
const originalCreateSupabaseAdmin = adminModule.createSupabaseAdmin;
const originalGetKillSwitchState = killSwitchModule.getKillSwitchState;
const originalCheckChatRateLimit = rateLimitModule.checkChatRateLimit;
const originalT = messagesModule.t;

test.after(() => {
  authModule.getCurrentUser = originalGetCurrentUser;
  entityAuthModule.getEntityRole = originalGetEntityRole;
  adminModule.createSupabaseAdmin = originalCreateSupabaseAdmin;
  killSwitchModule.getKillSwitchState = originalGetKillSwitchState;
  rateLimitModule.checkChatRateLimit = originalCheckChatRateLimit;
  messagesModule.t = originalT;
});

function makeActionAdmin(capturedInserts) {
  class QB {
    constructor(table) { this.table = table; }
    select() { return this; }
    eq() { return this; }
    is() { return this; }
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
      if (this.table === "ai_kill_switches") {
        return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
  }
  return { from: (table) => new QB(table) };
}

test("action: stored message metadata carries provider_used = 'fallback' when primary fails with 503", async () => {
  resetEnv();
  process.env.OPENROUTER_API_KEY = "fallback-key-present";
  const primary = fakeFailingProvider("gemini", "Gemini API responded with status 503: service unavailable");
  const fallback = fakeSucceedingProvider("openrouter");
  tenantProviderModule.getTenantAIProvider = async () => primary.provider;
  providerFactoryModule.getAIProvider = () => fallback.provider;

  const inserts = [];
  authModule.getCurrentUser = async () => ({ id: "user-1" });
  entityAuthModule.getEntityRole = async () => "owner";
  adminModule.createSupabaseAdmin = () => makeActionAdmin(inserts);
  killSwitchModule.getKillSwitchState = async () => ({ blocked: false });
  rateLimitModule.checkChatRateLimit = async () => ({ allowed: true });
  messagesModule.t = (key) => key;

  const actionPath = path.join(ROOT, "lib", "actions", "organizer-ai.ts");
  delete require.cache[require.resolve(actionPath)];
  const { sendOrganizerMessageAction } = require(actionPath);

  await sendOrganizerMessageAction("org-1", "What's our revenue?", "conv-existing");

  const messageInsert = inserts.find((i) => i.sender_type === "ai");
  assert.ok(messageInsert, "an outbound AI message must have been inserted");
  assert.equal(messageInsert.metadata.provider_used, "fallback");
});
