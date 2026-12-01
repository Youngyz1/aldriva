/**
 * lib/ai/__tests__/organizer-assistant-engine-greeting.test.cjs
 *
 * Commit 14c: runOrganizerAssistantTurn's deterministic greeting
 * short-circuit (lib/ai/greeting.ts's isGreetingOnly, wired in at step 4c,
 * after the kill-switch/forbidden-intent/inapplicable-request gates and
 * before tool selection). A bare greeting must never reach the provider at
 * all (zero model/tool calls, fixed reply, toolStepsCount: 0). A message
 * that is a greeting PLUS a real question must still reach the provider
 * normally -- the short-circuit must not swallow any real request.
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

test("runOrganizerAssistantTurn: a bare greeting never calls the provider (zero model/tool calls)", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "", toolCalls: [] };
    },
    generateText: async () => {
      providerCalled = true;
      return { text: "unused" };
    },
  });

  for (const greeting of ["hi", "Hello!", "thanks", "bonjour", "merci"]) {
    providerCalled = false;
    const result = await runOrganizerAssistantTurn(greeting, [], BASE_CTX);
    assert.equal(providerCalled, false, `provider must never be called for "${greeting}"`);
    assert.equal(result.proposal, null);
    assert.equal(result.toolStepsCount, 0);
    assert.equal(result.refusalReason, "greeting");
    assert.equal(typeof result.text, "string");
    assert.ok(result.text.length > 0, "a fixed, non-empty reply must still be returned");
  }
});

test("runOrganizerAssistantTurn: a greeting plus a real question still reaches the provider normally", async () => {
  resetState();
  let providerCalled = false;
  let capturedMessages = null;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async (messages) => {
      providerCalled = true;
      capturedMessages = messages;
      return { text: "Here is your revenue summary.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("hi, what's our revenue this month?", [], BASE_CTX);

  assert.equal(providerCalled, true, "a message that also asks a real question must reach the provider");
  assert.notEqual(result.refusalReason, "greeting");
  assert.ok(capturedMessages, "the provider must have received the message chain");
  assert.equal(result.text, "Here is your revenue summary.");
});
