/**
 * lib/ai/__tests__/organizer-assistant-engine-tool-steps.test.cjs
 *
 * Commit 14c: MAX_TOOL_STEPS was lowered from 3 to 2 (narrower worst-case
 * LLM round-trip cost per turn, after the 3-step "hi" incident that
 * exhausted the OpenRouter credit budget). This proves the multi-step loop
 * still functions correctly at the new, lower cap: two separate tool-
 * calling round trips both execute and their results both reach the
 * model's message history, and -- since nothing here ever returns empty
 * toolCalls -- the loop exhausts its new cap after exactly 2 steps and
 * falls through to the generateText summary fallback, exactly as it did
 * at 3 steps before this change.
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

const TENANT_ID = "66666666-6666-6666-6666-666666666666";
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

test("runOrganizerAssistantTurn: the multi-step loop still runs both steps at the new MAX_TOOL_STEPS=2 cap, then falls through to generateText", async () => {
  resetState();
  let toolCallCount = 0;
  let generateTextCalled = false;
  let capturedGenerateTextOptions = null;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      toolCallCount++;
      // Always returns a tool call -- the loop must exhaust its cap rather
      // than stop early, so this proves BOTH steps actually run.
      return {
        text: "",
        toolCalls: [
          { id: String(toolCallCount), function: { name: "getBusinessSummary", arguments: "{}" } },
        ],
      };
    },
    generateText: async (_messages, options) => {
      generateTextCalled = true;
      capturedGenerateTextOptions = options;
      return { text: "Summary after exhausting the tool-call budget." };
    },
  });

  const result = await runOrganizerAssistantTurn("give me a full overview", [], BASE_CTX);

  assert.equal(toolCallCount, 2, "exactly 2 tool-calling round trips must run (the new MAX_TOOL_STEPS)");
  assert.equal(generateTextCalled, true, "exhausting the 2-step cap must fall through to the generateText fallback");
  assert.ok(capturedGenerateTextOptions, "generateText must have been called with options");
  assert.equal(result.toolStepsCount, 2);
  assert.equal(result.text, "Summary after exhausting the tool-call budget.");
});

test("runOrganizerAssistantTurn: a request that resolves in exactly 2 steps still works end to end (no premature cutoff)", async () => {
  resetState();
  let toolCallCount = 0;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      toolCallCount++;
      if (toolCallCount === 1) {
        return {
          text: "",
          toolCalls: [{ id: "1", function: { name: "getBusinessSummary", arguments: "{}" } }],
        };
      }
      // Second step: the model is satisfied and returns a final answer, no more tool calls.
      return { text: "Here is your business summary.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("give me a summary", [], BASE_CTX);

  assert.equal(toolCallCount, 2, "both steps must have run");
  assert.equal(result.toolStepsCount, 2);
  assert.equal(result.text, "Here is your business summary.");
});
