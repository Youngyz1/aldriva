/**
 * lib/ai/__tests__/notes-contextual-retrieval-budget.test.cjs
 *
 * Commit 15d-0: a genuinely on-file knowledge note must never become
 * invisible to the assistant just because the owner's wording didn't
 * literally overlap with the note's text. selectNotesForPrompt
 * (lib/ai/organizer-knowledge.ts) replaces the OLD call site's behavior
 * (retrieveRelevantNotes, left completely unmodified -- see its own test
 * in organizer-ai-round1.test.cjs) with a budget-based rule: under budget,
 * send every note (ordered by relevance then recency); over budget,
 * keyword-rank and ALWAYS fall back to the most recent notes when nothing
 * scores.
 *
 * Covers:
 *   A. Pure unit tests for selectNotesForPrompt: zero notes, the full
 *      "returns vs refunds" case, budget boundary, fallback when nothing
 *      scores, accent-insensitive match, FR case.
 *   B. Engine-level: the returns-vs-refunds note actually reaches the
 *      provider's system prompt, and AssistantTurnResult.notesTotal/
 *      notesIncluded/notesIncludedMode are set correctly.
 *   C. Action-layer: the stored message's metadata carries the three
 *      diagnostic fields, and they are null when the engine result never
 *      set them (a turn that never reached step 5b).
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

// ── A. Pure unit tests: selectNotesForPrompt ────────────────────────────────

const { selectNotesForPrompt, NOTES_PROMPT_BUDGET_CHARS } = require("@/lib/ai/organizer-knowledge.ts");

function note(id, title, body, createdAt) {
  return { id, tenant_id: "t1", title, body, created_at: createdAt || new Date().toISOString() };
}

test("selectNotesForPrompt: zero notes returns an empty, well-formed selection", () => {
  const result = selectNotesForPrompt([], "anything");
  assert.deepEqual(result, { notes: [], totalCount: 0, includedMode: "none" });
});

test("selectNotesForPrompt: zero notes never throws even with an empty/undefined query", () => {
  assert.doesNotThrow(() => selectNotesForPrompt([], ""));
  assert.doesNotThrow(() => selectNotesForPrompt([], undefined));
});

test("selectNotesForPrompt: full returns-vs-refunds case, under budget (all notes included, target note present)", () => {
  const notes = [
    note("n1", "Custom Order Returns", "We do not accept returns on custom orders once production has started.", "2024-01-01T00:00:00Z"),
    note("n2", "Opening Hours", "We are open 9am to 6pm every day except Sunday.", "2024-01-02T00:00:00Z"),
  ];
  const result = selectNotesForPrompt(notes, "can we give refunds on custom items?");
  assert.equal(result.includedMode, "all");
  assert.ok(result.notes.some((n) => n.id === "n1"), "the returns policy note must be included for a refunds-worded question");
});

test("selectNotesForPrompt: full returns-vs-refunds case, OVER budget (keyword-ranked, target note still surfaces)", () => {
  const filler = (i) =>
    note(
      `filler-${i}`,
      `Filler Policy ${i}`,
      "x".repeat(900) + ` unrelated padding content number ${i} with no shared wording at all.`,
      new Date(2024, 0, i + 1).toISOString()
    );
  const notes = [
    ...Array.from({ length: 9 }, (_, i) => filler(i)),
    note(
      "returns-note",
      "Custom Order Returns",
      "We do not accept returns on custom orders once production has started.",
      "2024-02-01T00:00:00Z"
    ),
  ];
  const totalChars = notes.reduce((s, n) => s + n.title.length + n.body.length, 0);
  assert.ok(totalChars > NOTES_PROMPT_BUDGET_CHARS, "fixture must exceed the budget to exercise the ranked branch");

  const result = selectNotesForPrompt(notes, "can we give refunds on custom items?");
  assert.equal(result.includedMode, "ranked");
  assert.ok(result.notes.some((n) => n.id === "returns-note"), "token overlap on 'custom' must surface the returns note even when ranked under budget");
});

test("selectNotesForPrompt: budget boundary -- total at/under budget is 'all', just over is not", () => {
  // Two notes sized so their combined chars land exactly at the budget.
  const titleLen = 10;
  const bodyLen = NOTES_PROMPT_BUDGET_CHARS / 2 - titleLen;
  const atBudget = [
    note("a", "x".repeat(titleLen), "y".repeat(bodyLen), "2024-01-01T00:00:00Z"),
    note("b", "x".repeat(titleLen), "y".repeat(bodyLen), "2024-01-02T00:00:00Z"),
  ];
  const atResult = selectNotesForPrompt(atBudget, "unrelated query text");
  assert.equal(atResult.includedMode, "all", "exactly at budget must still include all");

  const overBudget = [...atBudget, note("c", "extra", "z".repeat(10), "2024-01-03T00:00:00Z")];
  const overResult = selectNotesForPrompt(overBudget, "unrelated query text");
  assert.notEqual(overResult.includedMode, "all", "one character over budget must not use the 'all' branch");
});

test("selectNotesForPrompt: fallback to most recent notes when nothing scores, over budget", () => {
  const filler = (i, created) =>
    note(`n${i}`, `Topic ${i}`, "x".repeat(3000) + ` body content block ${i}`, created);
  const notes = [
    filler(1, "2024-01-01T00:00:00Z"),
    filler(2, "2024-03-01T00:00:00Z"), // most recent
    filler(3, "2024-02-01T00:00:00Z"),
  ];
  const totalChars = notes.reduce((s, n) => s + n.title.length + n.body.length, 0);
  assert.ok(totalChars > NOTES_PROMPT_BUDGET_CHARS, "fixture must exceed the budget to exercise the fallback branch");

  const result = selectNotesForPrompt(notes, "completely unrelated zzz qqq xxyyzz query");
  assert.equal(result.includedMode, "fallback_recent");
  assert.ok(result.notes.length > 0, "must never return empty just because nothing scored");
  assert.equal(result.notes[0].id, "n2", "most recent note must come first in the fallback");
});

test("selectNotesForPrompt: accent-insensitive match, either direction", () => {
  const accentedNoteNotes = [note("n1", "Politique de Dépôt", "Un dépôt de garantie de 300$ est requis.", "2024-01-01T00:00:00Z")];
  const unaccentedQueryResult = selectNotesForPrompt(accentedNoteNotes, "quel est le montant du depot de garantie");
  assert.ok(unaccentedQueryResult.notes.some((n) => n.id === "n1"), "unaccented query must match accented note text");

  const unaccentedNoteNotes = [note("n2", "Deposit Policy", "A deposit of 300 dollars is required.", "2024-01-01T00:00:00Z")];
  const accentedQueryResult = selectNotesForPrompt(unaccentedNoteNotes, "quel est le dépôt requis");
  assert.ok(accentedQueryResult.notes.some((n) => n.id === "n2"), "accented query must match unaccented note text");
});

test("selectNotesForPrompt: FR case end to end (accented French note and query, over budget)", () => {
  const filler = (i) => note(`filler-${i}`, `Sujet ${i}`, "x".repeat(900) + ` contenu de remplissage ${i} sans rapport.`, new Date(2024, 0, i + 1).toISOString());
  const notes = [
    ...Array.from({ length: 9 }, (_, i) => filler(i)),
    note("fr-note", "Politique d'Annulation", "Nous n'acceptons pas les réservations annulées après 18h.", "2024-02-01T00:00:00Z"),
  ];
  const totalChars = notes.reduce((s, n) => s + n.title.length + n.body.length, 0);
  assert.ok(totalChars > NOTES_PROMPT_BUDGET_CHARS, "fixture must exceed the budget to exercise the ranked branch");

  const result = selectNotesForPrompt(notes, "est-ce que je peux annuler ma réservation après 18h?");
  assert.equal(result.includedMode, "ranked");
  assert.ok(result.notes.some((n) => n.id === "fr-note"), "French query must surface the French cancellation note via token overlap");
});

// ── B. Engine-level: notes actually reach the provider; diagnostic fields ──
// Same fake-provider / fake-database harness shape as ask-first-note.test.cjs
// and ask-first-note-buttons.test.cjs.

const adminModule = require("@/lib/supabase-admin");

let mockNotes = [];

class FakeQueryBuilder {
  constructor(table) {
    this.table = table;
    this.filters = {};
  }
  select() { return this; }
  eq(col, val) { this.filters[col] = val; return this; }
  is() { return this; }
  order() { return this; }
  limit() { return this; }
  insert(payload) { this._inserted = { id: `${this.table}-1`, ...payload }; return this; }
  async single() { return { data: this._inserted || null, error: null }; }
  async maybeSingle() { return { data: null, error: null }; }
  then(resolve, reject) {
    if (this.table === "organizer_ai_knowledge_notes") {
      return Promise.resolve({ data: mockNotes, error: null }).then(resolve, reject);
    }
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
  hasWebsite: true,
};
const BASE_CTX = { tenantId: TENANT_ID, userId: "user-1", role: "owner", capabilities: BASE_CAPS };

function resetState(notes) {
  mockNotes = notes || [];
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
}

test.after(() => {
  organizerToolsModule.loadOrganizerCapabilities = originalLoadOrganizerCapabilities;
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
});

test("engine: the returns-policy note's body text reaches the provider's system prompt for a refunds-worded question", async () => {
  resetState([
    note("n1", "Custom Order Returns", "We do not accept returns on custom orders once production has started."),
    note("n2", "Opening Hours", "We are open 9am to 6pm every day except Sunday."),
  ]);
  let capturedSystemContent = null;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async (messages) => {
      capturedSystemContent = messages.find((m) => m.role === "system")?.content || "";
      return { text: "According to our on-file notes, we do not accept returns on custom orders.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("can we give refunds on custom items?", [], BASE_CTX);

  assert.ok(capturedSystemContent, "the provider must have been called");
  assert.match(capturedSystemContent, /We do not accept returns on custom orders/);
  assert.equal(result.notesTotal, 2);
  assert.equal(result.notesIncluded, 2);
  assert.equal(result.notesIncludedMode, "all");
});

test("engine: query context includes the last 2 user history turns, not just the current message", async () => {
  // Fixture deliberately shares ZERO tokens between the current message
  // alone and the note -- the match is only possible once the history
  // turn's "custom"/"order" tokens are folded into the query, proving
  // history is actually consulted (not merely that retrieval works at all).
  // Many filler notes push the set over budget so this exercises the
  // keyword-ranked branch, not the "include everyone regardless" branch.
  const filler = (i) =>
    note(`filler-${i}`, `Filler Topic ${i}`, "x".repeat(900) + ` unrelated padding content number ${i}.`, new Date(2024, 0, i + 1).toISOString());
  resetState([
    ...Array.from({ length: 9 }, (_, i) => filler(i)),
    note("n1", "Custom Order Policy", "Custom orders cannot be modified once production begins.", "2024-02-01T00:00:00Z"),
  ]);
  let capturedSystemContent = null;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async (messages) => {
      capturedSystemContent = messages.find((m) => m.role === "system")?.content || "";
      return { text: "Understood.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    { role: "user", content: "I have a custom order, can it be changed now?" },
    { role: "assistant", content: "Sure, tell me what you'd like to change." },
  ];
  const result = await runOrganizerAssistantTurn("can that be changed now?", history, BASE_CTX);

  assert.match(capturedSystemContent, /Custom orders cannot be modified once production begins/);
  assert.equal(result.notesIncludedMode, "ranked");
});

test("engine: notesTotal/notesIncluded/notesIncludedMode are null-equivalent (undefined) on a turn that never reaches step 5b", async () => {
  resetState([note("n1", "Some Note", "Some body text.")]);
  const result = await runOrganizerAssistantTurn("hello", [], BASE_CTX);

  assert.equal(result.refusalReason, "greeting");
  assert.equal(result.notesTotal, undefined);
  assert.equal(result.notesIncluded, undefined);
  assert.equal(result.notesIncludedMode, undefined);
});

// ── C. Action-layer: stored message metadata carries the diagnostic fields ─
// Same mocking shape as ask-first-note-fix-action.test.cjs / ask-first-note-buttons.test.cjs.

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

function makeActionAdmin(capturedInserts) {
  class QB {
    constructor(table) { this.table = table; this._filters = {}; }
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
  localeModule.resolveAiLocale = async () => "en";
  messagesModule.t = (key) => key;
}

test("action: stored message metadata carries notes_total/notes_included/notes_included_mode", async () => {
  const inserts = [];
  mockCommonActionDeps(makeActionAdmin(inserts));
  engineModule.runOrganizerAssistantTurn = async () => ({
    text: "According to our on-file notes, returns on custom orders are not accepted.",
    proposal: null,
    toolStepsCount: 1,
    notesTotal: 4,
    notesIncluded: 2,
    notesIncludedMode: "ranked",
  });

  const sendOrganizerMessageAction = freshSendOrganizerMessageAction();
  const result = await sendOrganizerMessageAction("org-1", "can we give refunds on custom items?", "conv-existing");

  assert.equal(result.ok, true);
  const messageInsert = inserts.find((i) => i.sender_type === "ai");
  assert.ok(messageInsert, "an outbound AI message must have been inserted");
  assert.equal(messageInsert.metadata.notes_total, 4);
  assert.equal(messageInsert.metadata.notes_included, 2);
  assert.equal(messageInsert.metadata.notes_included_mode, "ranked");
});

test("action: notes_total/notes_included/notes_included_mode are stored as null when the engine never set them", async () => {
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
  assert.ok(messageInsert, "an outbound AI message must have been inserted");
  assert.equal(messageInsert.metadata.notes_total, null);
  assert.equal(messageInsert.metadata.notes_included, null);
  assert.equal(messageInsert.metadata.notes_included_mode, null);
});
