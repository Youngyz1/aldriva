/**
 * lib/ai/__tests__/prompt-size-budget.test.cjs
 *
 * Commit 16f: prompt size reduction.
 *   - NOTES_PROMPT_BUDGET_CHARS is 3000 and selectNotesForPrompt caps notes at 3000 chars.
 *   - Engine history window sends at most the 6 most recent history messages to the provider.
 *   - Typical restaurant turn (system prompt + 6-message history) stays under 16,000 chars (~4,000 tokens).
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
  async maybeSingle() { return { data: null, error: null }; }
  then(resolve, reject) {
    if (this.table === "ai_kill_switches") {
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
    return Promise.resolve({ data: [], error: null }).then(resolve, reject);
  }
}
adminModule.createSupabaseAdmin = () => ({ from: (table) => new FakeQueryBuilder(table) });

const {
  NOTES_PROMPT_BUDGET_CHARS,
  selectNotesForPrompt,
  wrapLiveSettingsInSystemContainer,
  wrapProfileInUntrustedContainer,
  wrapNotesInUntrustedContainer,
} = require("@/lib/ai/organizer-knowledge");
const {
  buildOrganizerAssistantSystemPrompt,
  runOrganizerAssistantTurn,
} = require("@/lib/ai/organizer-assistant-engine");
const organizerToolsModule = require("@/lib/ai/organizer-tools");
const tenantProviderModule = require("@/lib/ai/tenant-provider");

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;

const TENANT_ID = "16161616-1616-1616-1616-161616161616";
const RESTAURANT_CAPS = {
  capabilities: ["menu", "products", "orders"],
  offerings: ["dine_in", "takeout"],
  businessTypes: ["restaurant"],
  hasMenu: true,
  hasProducts: true,
  hasServices: false,
  hasRentals: false,
  hasBookingsOrReservations: false,
  hasWebsite: true,
};
const BASE_CTX = { tenantId: TENANT_ID, userId: "user-1", role: "owner", capabilities: RESTAURANT_CAPS };

test.after(() => {
  organizerToolsModule.loadOrganizerCapabilities = originalLoadOrganizerCapabilities;
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
});

test("notes budget: NOTES_PROMPT_BUDGET_CHARS is 3000 and selectNotesForPrompt caps over-budget notes", () => {
  assert.equal(NOTES_PROMPT_BUDGET_CHARS, 3000);

  const notes = Array.from({ length: 10 }, (_, i) => ({
    id: `n-${i}`,
    tenant_id: TENANT_ID,
    title: `Policy ${i}`,
    body: "x".repeat(600),
    created_at: new Date(Date.UTC(2025, 0, i + 1)).toISOString(),
  }));

  const selection = selectNotesForPrompt(notes, "unrelated query");
  const selectedChars = selection.notes.reduce((sum, n) => sum + n.title.length + n.body.length, 0);
  assert.ok(selectedChars <= 3000, `expected selected note chars (${selectedChars}) <= 3000`);
  assert.equal(selection.includedMode, "fallback_recent");
});

test("history window: engine forwards at most the 6 most recent history messages to the provider", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => RESTAURANT_CAPS;

  let capturedMessages = null;
  tenantProviderModule.getTenantAIProvider = async () => ({
    id: "gemini",
    name: "gemini",
    toolCall: async (messages) => {
      capturedMessages = messages;
      return { text: "Done.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const history = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: `turn-${i + 1}`,
  }));

  await runOrganizerAssistantTurn("latest question", history, BASE_CTX);

  assert.ok(capturedMessages, "provider must have been called with messages");
  // 1 system + 6 history + 1 current user = 8 messages
  assert.equal(capturedMessages.length, 8);
  assert.equal(capturedMessages[0].role, "system");
  assert.deepEqual(
    capturedMessages.slice(1, 7).map((m) => m.content),
    ["turn-5", "turn-6", "turn-7", "turn-8", "turn-9", "turn-10"]
  );
  assert.equal(capturedMessages[7].content, "latest question");
});

test("prompt size ceiling: typical restaurant turn (system prompt + 6-message history) is under 16,000 chars (~4,000 tokens)", () => {
  const basePrompt = buildOrganizerAssistantSystemPrompt(RESTAURANT_CAPS);
  const liveSettingsBlock = wrapLiveSettingsInSystemContainer({
    businessName: "Bistro Savannah",
    businessTypes: ["restaurant"],
    address: "123 Main St, Montreal, QC",
    hours: "Mon-Sun 11:00-22:00",
    timezone: "America/Toronto",
    currency: "CAD",
    contact: { email: "hello@bistrosavannah.ca", phone: "514-555-0100", website: "https://bistrosavannah.ca" },
    offerings: ["dine_in", "takeout"],
  });
  const profileBlock = wrapProfileInUntrustedContainer({
    what_business_does: "West African and French fusion restaurant serving lunch and dinner.",
    location: "Montreal, QC",
    tone_of_voice: "Warm and welcoming",
    house_rules: "Reservations recommended on weekends.",
    contact_routing: "Call front desk for groups of 8+.",
  });
  const notes = Array.from({ length: 12 }, (_, i) => ({
    id: `note-${i}`,
    tenant_id: TENANT_ID,
    title: `Policy Note ${i}`,
    body: "Kitchen closes 30 minutes before closing; groups of 8+ have 18% gratuity. ".repeat(6),
    created_at: new Date(Date.UTC(2025, 0, i + 1)).toISOString(),
  }));
  const selection = selectNotesForPrompt(notes, "hours and policy");
  const notesBlock = wrapNotesInUntrustedContainer(selection.notes);

  const systemPromptChars =
    basePrompt.length +
    (liveSettingsBlock ? liveSettingsBlock.length + 2 : 0) +
    (profileBlock ? profileBlock.length + 2 : 0) +
    (notesBlock ? notesBlock.length + 2 : 0);

  const typicalHistoryChars = 6 * 250; // 6 messages ~250 chars each
  const totalChars = systemPromptChars + typicalHistoryChars;

  assert.ok(totalChars < 16000, `expected totalChars (${totalChars}) < 16000 (~4,000 tokens)`);
});
