/**
 * lib/ai/__tests__/organizer-assistant-engine-max-tokens.test.cjs
 *
 * Commit 14b-1: the organizer engine's two provider call sites
 * (provider.toolCall inside the multi-step loop, provider.generateText as
 * the loop-exhausted fallback) must each pass an explicit maxTokens cap.
 * Neither did before this change -- OpenRouter returned 402s asking for a
 * model/context-derived default completion budget (observed: 32768 and
 * 107599 tokens) when no cap was given. Proven here by capturing the exact
 * options object the engine hands to a fake provider, for both call sites.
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
  then(resolve, reject) {
    return Promise.resolve({ data: [], error: null }).then(resolve, reject);
  }
}
adminModule.createSupabaseAdmin = () => ({ from: (table) => new FakeQueryBuilder(table) });

const { runOrganizerAssistantTurn } = require("@/lib/ai/organizer-assistant-engine");
const organizerToolsModule = require("@/lib/ai/organizer-tools");
const tenantProviderModule = require("@/lib/ai/tenant-provider");

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;

const TENANT_ID = "44444444-4444-4444-4444-444444444444";
const BASE_CAPS = {
  capabilities: [],
  offerings: [],
  businessTypes: ["restaurant"],
  hasMenu: true,
  hasProducts: true,
  hasServices: false,
  hasRentals: false,
  hasBookingsOrReservations: false,
  hasWebsite: false,
};
const BASE_CTX = { tenantId: TENANT_ID, userId: "user-1", role: "owner", capabilities: BASE_CAPS };

function resetState() {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
}

test.after(() => {
  organizerToolsModule.loadOrganizerCapabilities = originalLoadOrganizerCapabilities;
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
});

test("runOrganizerAssistantTurn: provider.toolCall is called with a maxTokens cap", async () => {
  resetState();
  let capturedOptions = null;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async (_messages, _tools, options) => {
      capturedOptions = options;
      return { text: "Here is your summary.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  await runOrganizerAssistantTurn("What is our revenue this month?", [], BASE_CTX);

  assert.ok(capturedOptions, "toolCall must have been called");
  assert.equal(typeof capturedOptions.maxTokens, "number", "maxTokens must be a number");
  assert.ok(capturedOptions.maxTokens > 0, "maxTokens must be positive");
  assert.equal(capturedOptions.maxTokens, 2048, "toolCall's cap must be the named TOOL_CALL_MAX_TOKENS constant (2048)");
});

test("runOrganizerAssistantTurn: provider.generateText (the loop-exhausted fallback) is called with a maxTokens cap", async () => {
  resetState();
  let capturedOptions = null;
  let toolCallCount = 0;
  tenantProviderModule.getTenantAIProvider = async () => ({
    // Always returns a tool call so the loop runs out of MAX_TOOL_STEPS (3)
    // iterations without ever producing finalText, forcing the engine to
    // fall through to the generateText summary path.
    toolCall: async () => {
      toolCallCount++;
      return {
        text: "",
        toolCalls: [{ id: String(toolCallCount), function: { name: "getBusinessSummary", arguments: "{}" } }],
      };
    },
    generateText: async (_messages, options) => {
      capturedOptions = options;
      return { text: "Summary text." };
    },
  });

  await runOrganizerAssistantTurn("Give me a full overview", [], BASE_CTX);

  assert.ok(capturedOptions, "generateText must have been called");
  assert.equal(typeof capturedOptions.maxTokens, "number", "maxTokens must be a number");
  assert.ok(capturedOptions.maxTokens > 0, "maxTokens must be positive");
  assert.equal(capturedOptions.maxTokens, 1500, "generateText's cap must be the named SUMMARY_MAX_TOKENS constant (1500)");
});

// ── Provider-level plumbing: each provider's toolCall must actually forward
//    options.maxTokens into its request payload, not just the engine ──────

test("OpenRouterProvider.toolCall forwards options.maxTokens as max_tokens in the request body", async () => {
  const { OpenRouterProvider } = require("@/lib/ai/providers/openrouter.ts");
  const provider = new OpenRouterProvider({ apiKey: "test-key" });

  let capturedBody = null;
  const originalFetch = global.fetch;
  global.fetch = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: "ok", tool_calls: [] }, finish_reason: "stop" }] }),
    };
  };

  try {
    await provider.toolCall("hi", [], { maxTokens: 2048 });
  } finally {
    global.fetch = originalFetch;
  }

  assert.ok(capturedBody, "fetch must have been called");
  assert.equal(capturedBody.max_tokens, 2048);
});

test("GeminiProvider.toolCall forwards options.maxTokens into generationConfig.maxOutputTokens", async () => {
  const { GeminiProvider } = require("@/lib/ai/providers/gemini.ts");
  const provider = new GeminiProvider({ apiKey: "test-key" });

  let capturedBody = null;
  const originalFetch = global.fetch;
  global.fetch = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }] }),
    };
  };

  try {
    await provider.toolCall("hi", [], { maxTokens: 2048 });
  } finally {
    global.fetch = originalFetch;
  }

  assert.ok(capturedBody, "fetch must have been called");
  // Same padding formula as generateText/streamText: maxTokens + 2048, floored at 4096.
  assert.equal(capturedBody.generationConfig.maxOutputTokens, 4096);
});
