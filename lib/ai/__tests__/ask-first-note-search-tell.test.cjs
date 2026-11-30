/**
 * lib/ai/__tests__/ask-first-note-search-tell.test.cjs
 *
 * Commit 16c (Bug 2): "Search our menu items and tell me what is
 * currently available or sold out." and "the question is search the
 * menu and tell me what we have" were both wrongly offered as ask-first
 * notes. Neither opened with a verb IMPERATIVE_LEADING_RE recognized, and
 * each contained an EN_COPULA_RE-matching "is" buried in the sentence
 * ("what is currently available"), which made isDeclarativeStatement
 * return true with nothing to veto it.
 *
 * Fix: more leading command verbs (EN+FR) in IMPERATIVE_LEADING_RE, plus
 * two new unanchored vetoes checked anywhere in the message (same
 * mechanism REQUEST_MARKER_RE already uses) -- DIRECT_ADDRESS_VETO_RE
 * ("tell me"/"show me"/"give me"/"let me", "dis-moi"/"montre-moi"/
 * "donne-moi") and EMBEDDED_QUESTION_RE (what/which/how/when/where/who
 * immediately followed by is/are/do/does -- deliberately requiring
 * adjacency, never a wildcard gap, so "we close WHEN the kitchen IS
 * empty" is correctly left alone).
 *
 * Covers:
 *   A. The full evidence table: messages that must still be offered as
 *      candidates, messages already correctly rejected before this fix,
 *      and the two bug-report messages plus their siblings now fixed.
 *   B. The explicit false-positive risk case (EN + FR) that must stay
 *      accepted.
 *   C. Engine-level: the bug-report message reaches the provider, not
 *      the ask-first short-circuit.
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

const { detectAskFirstNoteCandidate, detectAskFirstCandidates } = require("@/lib/ai/conversational-note.ts");

// ── A. Evidence table ────────────────────────────────────────────────────

test("evidence table: messages that must still be offered as ask-first candidates", () => {
  const stillCandidates = [
    "we close on Sundays",
    "parking is behind the building",
    "our deposit is $200",
    "our wifi password is on the receipt",
    "we close when the kitchen is empty",
    "the sign says closed when it is raining",
  ];
  for (const message of stillCandidates) {
    assert.equal(detectAskFirstNoteCandidate(message), message, `"${message}" must still be a candidate`);
  }
});

test("evidence table (French): messages that must still be offered as ask-first candidates", () => {
  const stillCandidatesFr = ["nous fermons le dimanche", "le parking est derrière le bâtiment"];
  for (const message of stillCandidatesFr) {
    assert.equal(detectAskFirstNoteCandidate(message), message, `"${message}" must still be a candidate`);
  }
});

test("evidence table: pre-existing regression locks are unaffected by the new vetoes", () => {
  const alreadyNone = [
    "give me a summary",
    "apply a promo and mark both items sold out",
    "send me the report by 5pm EST",
    "give me the sales as of 5pm EST",
    "we make our bread fresh daily",
    "prices change on Fridays",
  ];
  for (const message of alreadyNone) {
    assert.equal(detectAskFirstNoteCandidate(message), null, `"${message}" must stay rejected`);
  }
});

test("evidence table: the two bug-report messages are now correctly rejected", () => {
  assert.equal(
    detectAskFirstNoteCandidate("Search our menu items and tell me what is currently available or sold out."),
    null
  );
  assert.equal(
    detectAskFirstNoteCandidate("the question is search the menu and tell me what we have"),
    null
  );
});

test("evidence table: new leading-verb vetoes (EN)", () => {
  const newlyRejected = [
    "Tell me what is on the menu today",
    "Show me what's available",
    "List the items that are sold out",
    "Find out what is on the menu",
    "Check what is available today",
    "Let me know what is available",
  ];
  for (const message of newlyRejected) {
    assert.equal(detectAskFirstNoteCandidate(message), null, `"${message}" must be rejected`);
  }
});

test("evidence table: REQUEST_MARKER_RE already catches this, unaffected by the new vetoes", () => {
  assert.equal(detectAskFirstNoteCandidate("Can you show me what is available"), null);
});

test("evidence table: an embedded question caught by EMBEDDED_QUESTION_RE even without 'tell me'", () => {
  assert.equal(detectAskFirstNoteCandidate("She said she'd check and tell him what is available"), null);
});

test("evidence table (French): new leading-verb and direct-address vetoes", () => {
  const newlyRejectedFr = [
    "Dis-moi ce qui est disponible",
    "Montre-moi le menu",
    "Donne-moi la liste des plats",
    "Cherche dans le menu ce qui est disponible",
    "Liste les plats en rupture de stock",
    "Vérifie ce qui est disponible",
  ];
  for (const message of newlyRejectedFr) {
    assert.equal(detectAskFirstNoteCandidate(message), null, `"${message}" must be rejected`);
  }
});

// ── B. False-positive risk: must stay accepted ───────────────────────────

test("false-positive risk: 'we close when the kitchen is empty' stays a candidate (when/is not adjacent)", () => {
  assert.equal(detectAskFirstNoteCandidate("we close when the kitchen is empty"), "we close when the kitchen is empty");
});

test("false-positive risk (French): 'nous fermons quand la cuisine est vide' stays a candidate (quand/est not adjacent)", () => {
  const r = detectAskFirstCandidates("nous fermons quand la cuisine est vide");
  assert.deepEqual(r, { kind: "single", candidate: "nous fermons quand la cuisine est vide" });
});

// ── List-detection path: same vetoes, same per-segment loop ──────────────

test("list detection: a segment with the direct-address veto (not a leading imperative, not hours-shaped) rejects the whole message, not a partial list", () => {
  // Segment 1 is deliberately NOT hours-shaped (so the pre-existing hours
  // carve-out doesn't short-circuit this test for an unrelated reason).
  // Segment 2 does not open with an imperative (it opens with "The"), so
  // this specifically isolates DIRECT_ADDRESS_VETO_RE's unanchored "tell
  // me" match, not the leading-imperative check.
  const r = detectAskFirstCandidates(
    "Our wifi password is on the receipt. The question is search and tell me what we have."
  );
  assert.deepEqual(r, { kind: "none" });
});

test("list detection: a segment with an embedded question veto rejects the whole message", () => {
  // Segment 1 is deliberately not hours-shaped, isolating segment 2's
  // EMBEDDED_QUESTION_RE match specifically.
  const r = detectAskFirstCandidates("Our wifi password is on the receipt. She asked what is on the menu.");
  assert.deepEqual(r, { kind: "none" });
});

// ── C. Engine-level ──────────────────────────────────────────────────────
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

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;

const TENANT_ID = "12121212-1212-1212-1212-121212121212";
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

test("engine: 'Search our menu items and tell me what is currently available or sold out.' reaches the provider, not the ask-first short-circuit", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "Here is what's available...", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn(
    "Search our menu items and tell me what is currently available or sold out.",
    [],
    BASE_CTX
  );

  assert.equal(providerCalled, true, "must reach the provider, not the ask-first shortcut");
  assert.notEqual(result.refusalReason, "note_ask_first");
});

test("engine: 'the question is search the menu and tell me what we have' reaches the provider", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "Here is what we have...", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn(
    "the question is search the menu and tell me what we have",
    [],
    BASE_CTX
  );

  assert.equal(providerCalled, true, "must reach the provider, not the ask-first shortcut");
  assert.notEqual(result.refusalReason, "note_ask_first");
});
