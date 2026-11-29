/**
 * lib/ai/__tests__/ask-first-note-fix.test.cjs
 *
 * Commit 15a-fix: three live findings against the 15a ask-first
 * conversational-note flow (lib/ai/__tests__/ask-first-note.test.cjs),
 * fixed additively -- no edits to that existing file or any other
 * existing test, mock, or fixture.
 *
 *   1. Locale: the ask-first template must be chosen from the OWNER'S
 *      CURRENT MESSAGE (detectOwnerMessageLocale), not resolveAiLocale's
 *      stored profile/cookie locale -- the cause of a live finding where
 *      an English message got a French reply.
 *   2. Request-marker veto: detectAskFirstNoteCandidate now also rejects
 *      a message containing a request marker (please/can you/could you/
 *      I want/I need, or a bare action verb: update/fix/change/make/add/
 *      remove/set/create) ANYWHERE in the text, not just at the lead --
 *      so "the menu is outdated, please update it" falls through to the
 *      model instead of being offered as a note.
 *   3. No/non decline: a bare "no"/"non" in a valid ask-first context
 *      (same role + marker + template check as "yes") gets a
 *      deterministic decline, zero model calls, in the SAME language the
 *      ask-first question was asked in (recoverAskFirstLocale).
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

const {
  detectOwnerMessageLocale,
  detectAskFirstNoteCandidate,
  isDeclarativeStatement,
  buildAskFirstText,
  isNarrowNo,
  recoverAskFirstLocale,
} = require("@/lib/ai/conversational-note.ts");

// ── A. Locale-from-message (finding 1) ──────────────────────────────────

test("detectOwnerMessageLocale: picks the locale from the message itself, defaulting to en", () => {
  assert.equal(detectOwnerMessageLocale("we close on Sundays"), "en");
  assert.equal(detectOwnerMessageLocale("parking is behind the building"), "en");
  assert.equal(detectOwnerMessageLocale(""), "en");
  assert.equal(detectOwnerMessageLocale("   "), "en");
  assert.equal(detectOwnerMessageLocale("Nous sommes fermés le dimanche"), "fr");
  assert.equal(detectOwnerMessageLocale("nous sommes fermes le dimanche"), "fr", "accents optional via the word-list fallback");
  assert.equal(detectOwnerMessageLocale("Le parking est derrière le bâtiment"), "fr", "widened FRENCH_WORD_RE now recognizes 'le'/'est'/'derrière' (commit 15c)");
});

// Gate 2 bugfix: an accented LOANWORD inside an otherwise English sentence
// must never be classified as French -- only real French function words
// (FRENCH_WORD_RE) count now, not the mere presence of an accent mark.
test("detectOwnerMessageLocale: an accented English loanword alone must NOT be classified as French", () => {
  assert.equal(detectOwnerMessageLocale("the café is closed on Mondays"), "en");
  assert.equal(detectOwnerMessageLocale("our entrée special is jollof rice"), "en");
  assert.equal(detectOwnerMessageLocale("we serve crème brûlée on Fridays"), "en");
});

// ── B. Request-marker veto (finding 2) -- veto table, including the four
//      Condition 1 ordinary statements, reported precisely ─────────────

test("detectAskFirstNoteCandidate: request-marker veto rejects the live finding and its variants", () => {
  const vetoedCases = [
    "the menu is outdated, please update it",
    "please update the menu",
    "can you fix the website",
    "could you fix the website",
    "I want to change our hours description",
    "I need to add a new rule",
    "our website needs a fix",
  ];
  for (const t of vetoedCases) {
    assert.equal(detectAskFirstNoteCandidate(t), null, `detectAskFirstNoteCandidate("${t}") must be vetoed`);
  }
});

test("detectAskFirstNoteCandidate: still accepts genuine declarative statements with no request marker, unchanged", () => {
  assert.equal(detectAskFirstNoteCandidate("we close on Sundays"), "we close on Sundays");
  assert.equal(
    detectAskFirstNoteCandidate("parking is behind the building"),
    "parking is behind the building"
  );
  assert.equal(detectAskFirstNoteCandidate("our policy is no refunds"), "our policy is no refunds");
});

/**
 * Condition 1 of the Gate 2 approval: report precisely which of these four
 * ORDINARY statements the request-marker veto (as planned, word-boundary
 * matches on update/fix/change/make/add/remove/set/create ANYWHERE in the
 * text) incorrectly rejects. All four end up with no ask-first candidate
 * (null), but by two DIFFERENT mechanisms:
 *
 *   - "we make our bread fresh daily"   -> isDeclarativeStatement TRUE
 *     (subject-prefix "we"); REQUEST_MARKER_RE matches "make" -> rejected
 *     BY THE NEW VETO.
 *   - "our deposit is set at $200"      -> isDeclarativeStatement TRUE
 *     (copula "is"); REQUEST_MARKER_RE matches "set" -> rejected BY THE
 *     NEW VETO.
 *   - "we add a service charge"         -> isDeclarativeStatement TRUE
 *     (subject-prefix "we"); REQUEST_MARKER_RE matches "add" -> rejected
 *     BY THE NEW VETO.
 *   - "prices change on Fridays"        -> isDeclarativeStatement is
 *     already FALSE on its own (no subject-prefix, no copula verb) --
 *     this one was never offered even BEFORE this fix, and the new veto
 *     is never reached for it (short-circuited earlier).
 *
 * This is the accepted tradeoff documented in conversational-note.ts's
 * REQUEST_MARKER_RE comment: the only consequence of an over-veto is a
 * missed ask-first opportunity (the message still reaches the model
 * normally) -- never a wrong note being offered or saved. Not narrowed
 * further per the Gate 2 approval ("use word-boundary matches exactly as
 * planned").
 */
test("Condition 1 report: the four ordinary statements are all rejected, by two different mechanisms", () => {
  assert.equal(isDeclarativeStatement("we make our bread fresh daily"), true);
  assert.equal(detectAskFirstNoteCandidate("we make our bread fresh daily"), null, "rejected by the new request-marker veto (\"make\")");

  assert.equal(isDeclarativeStatement("our deposit is set at $200"), true);
  assert.equal(detectAskFirstNoteCandidate("our deposit is set at $200"), null, "rejected by the new request-marker veto (\"set\")");

  assert.equal(isDeclarativeStatement("we add a service charge"), true);
  assert.equal(detectAskFirstNoteCandidate("we add a service charge"), null, "rejected by the new request-marker veto (\"add\")");

  assert.equal(isDeclarativeStatement("prices change on Fridays"), false, "already false before this fix -- no subject-prefix, no copula");
  assert.equal(detectAskFirstNoteCandidate("prices change on Fridays"), null, "rejected by the pre-existing declarative check, not the new veto");
});

// ── C. Engine-level tests through runOrganizerAssistantTurn, fake provider
//      and fake database (same harness shape as ask-first-note.test.cjs) ──

const adminModule = require("@/lib/supabase-admin");

let mockKillSwitchQueue = null;
let killSwitchQueryCount = 0;
const dbCalls = [];
const mockWebsiteRow = { id: "web-1" };
const mockWebsiteContentRow = { content: {} };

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
  insert(payload) {
    dbCalls.push({ action: "insert", table: this.table, payload });
    this._inserted = { id: `${this.table}-1`, ...payload };
    return this;
  }
  async single() {
    if (this.table === "organizer_ai_proposals") return { data: this._inserted, error: null };
    return { data: null, error: null };
  }
  async maybeSingle() {
    if (this.table === "tenant_websites") return { data: mockWebsiteRow, error: null };
    if (this.table === "website_content") return { data: mockWebsiteContentRow, error: null };
    return { data: null, error: null };
  }
  then(resolve, reject) {
    if (this.table === "ai_kill_switches") {
      killSwitchQueryCount++;
      const rows = mockKillSwitchQueue ? mockKillSwitchQueue(this._scope, killSwitchQueryCount) : [];
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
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
  dbCalls.length = 0;
  killSwitchQueryCount = 0;
  mockKillSwitchQueue = null;
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
}

test.after(() => {
  organizerToolsModule.loadOrganizerCapabilities = originalLoadOrganizerCapabilities;
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
  localeModule.resolveAiLocale = originalResolveAiLocale;
});

function noteInserts() {
  return dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals");
}

test("engine: an English statement gets the EN ask-first template even when resolveAiLocale is mocked to return 'fr' -- proves the build-locale source is now the message, not the profile/cookie", async () => {
  resetState();
  let resolveAiLocaleCalled = false;
  localeModule.resolveAiLocale = async () => {
    resolveAiLocaleCalled = true;
    return "fr";
  };
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const result = await runOrganizerAssistantTurn("we close on Sundays", [], BASE_CTX);

  assert.equal(providerCalled, false);
  assert.equal(
    result.text,
    'I noticed you mentioned: "we close on Sundays". Want me to save that as a note?',
    "must be the EN template regardless of the mocked profile/cookie locale"
  );
  assert.equal(resolveAiLocaleCalled, false, "resolveAiLocale must not even be called for this path anymore");
});

/**
 * isDeclarativeStatement is deliberately English-only (documented in
 * conversational-note.ts's header -- "French declarative-statement
 * detection is out of scope, logged not fixed"), so a PURELY French
 * sentence ("Nous sommes fermés...") never reaches detectOwnerMessageLocale
 * via the detection path at all -- it fails isDeclarativeStatement first
 * and falls through to the model, unrelated to this fix. This test
 * instead proves the BUILD-LOCALE WIRING itself: a message that IS
 * declarative by the existing English heuristic (subject-prefix "we")
 * but also carries a French word ("merci") gets the FR template, not the
 * EN one -- i.e. detectOwnerMessageLocale's result genuinely reaches
 * buildAskFirstText end to end through the engine, not just hard-coded.
 */
test("engine: a declarative statement carrying a French word gets the FR ask-first template (build-locale wiring, end to end)", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "", toolCalls: [] }),
    generateText: async () => ({ text: "" }),
  });

  const candidate = "we close on Sundays, merci";
  const result = await runOrganizerAssistantTurn(candidate, [], BASE_CTX);

  assert.equal(
    result.text,
    buildAskFirstText(candidate, "fr"),
    "must be the FR template once detectOwnerMessageLocale detects a French signal"
  );
});

test("engine: 'the menu is outdated, please update it' reaches the provider, never the ask-first text", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "I'll flag the menu as needing an update.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("the menu is outdated, please update it", [], BASE_CTX);

  assert.equal(providerCalled, true, "a request-marker-vetoed message must fall through to the model");
  assert.notEqual(result.refusalReason, "note_ask_first");
  assert.equal(noteInserts().length, 0);
});

test("engine: a bare 'no' in a valid EN ask-first context gets a deterministic English decline, zero provider calls, no proposal", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "unused", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    {
      role: "assistant",
      content: 'I noticed you mentioned: "parking is behind the building". Want me to save that as a note?',
      metadata: { kind: "note_ask_first" },
    },
  ];
  const result = await runOrganizerAssistantTurn("no", history, BASE_CTX);

  assert.equal(providerCalled, false, "a valid ask-first decline must never reach the model");
  assert.equal(result.text, "Okay, I won't save that.");
  assert.equal(result.proposal, null);
  assert.equal(result.refusalReason, "note_ask_first_declined");
  assert.equal(noteInserts().length, 0);
});

test("engine: a bare 'non' in a valid FR ask-first context gets a deterministic French decline, in the SAME language as the ask-first template", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "unused", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    {
      role: "assistant",
      content: buildAskFirstText("le parking est derrière le bâtiment", "fr"),
      metadata: { kind: "note_ask_first" },
    },
  ];
  const result = await runOrganizerAssistantTurn("non", history, BASE_CTX);

  assert.equal(providerCalled, false);
  assert.equal(result.text, "D'accord, je ne l'enregistrerai pas.");
  assert.equal(result.proposal, null);
  assert.equal(result.refusalReason, "note_ask_first_declined");
  assert.equal(noteInserts().length, 0);
});

test("engine: 'no' with NO valid ask-first context falls through to the model, unaffected", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "unused", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("no", [], BASE_CTX);

  assert.equal(providerCalled, true);
  assert.notEqual(result.refusalReason, "note_ask_first_declined");
});

test("regression lock: 'no thanks' in a valid ask-first context still cancels silently and falls through to the model (isNarrowNo is an exact-match set, not a prefix match)", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "unused", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    {
      role: "assistant",
      content: 'I noticed you mentioned: "parking is behind the building". Want me to save that as a note?',
      metadata: { kind: "note_ask_first" },
    },
  ];
  const result = await runOrganizerAssistantTurn("no thanks", history, BASE_CTX);

  assert.equal(providerCalled, true, "'no thanks' must still fall through to the model, not the new decline branch");
  assert.notEqual(result.refusalReason, "note_ask_first_declined");
  assert.equal(result.proposal, null);
  assert.equal(noteInserts().length, 0);
});

test("isNarrowNo: exact matches only (en/fr), case/punctuation-insensitive; longer phrases are not a no", () => {
  for (const n of ["no", "No.", "NOPE!", "nah", "non"]) {
    assert.equal(isNarrowNo(n), true, `isNarrowNo("${n}") must be true`);
  }
  for (const n of ["no thanks", "not now", "", "non merci"]) {
    assert.equal(isNarrowNo(n), false, `isNarrowNo("${n}") must be false`);
  }
});

test("recoverAskFirstLocale: agrees with which template matched, or null for neither", () => {
  assert.equal(recoverAskFirstLocale(buildAskFirstText("we close on Sundays", "en")), "en");
  assert.equal(recoverAskFirstLocale(buildAskFirstText("we close on Sundays", "fr")), "fr");
  assert.equal(recoverAskFirstLocale("garbage"), null);
  assert.equal(recoverAskFirstLocale(""), null);
});

// ── Gate 2 additions (15a-fix) ─────────────────────────────────────────────

test("detectAskFirstNoteCandidate: FR request markers are vetoed", () => {
  const vetoedFr = [
    "le menu est dépassé, s'il vous plaît mettez-le à jour",
    "peux-tu corriger le site web",
    "pouvez-vous modifier les horaires",
    "je veux changer la description",
    "j'ai besoin d'ajouter une règle",
    "merci de supprimer cette section",
    "veuillez mettre à jour le menu",
  ];
  for (const t of vetoedFr) {
    assert.equal(detectAskFirstNoteCandidate(t), null, `FR request must be vetoed: "${t}"`);
  }
});

test("detectAskFirstNoteCandidate: valid EN/FR declarative notes still accepted (no request marker)", () => {
  const accepted = [
    "parking is behind the building",
    "we close on Sundays",
    "we are closed on Mondays",
    "our wifi password is on the receipt",
  ];
  for (const t of accepted) {
    assert.equal(detectAskFirstNoteCandidate(t), t, `valid note must be accepted: "${t}"`);
  }
});

test("engine: FR ask-first template + 'no' gives deterministic FR decline (stored ask-first language)", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "unused", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });
  const history = [{
    role: "assistant",
    content: buildAskFirstText("le parking est derrière le bâtiment", "fr"),
    metadata: { kind: "note_ask_first" },
  }];
  const result = await runOrganizerAssistantTurn("no", history, BASE_CTX);
  assert.equal(providerCalled, false);
  assert.equal(result.text, "D'accord, je ne l'enregistrerai pas.");
  assert.equal(result.refusalReason, "note_ask_first_declined");
  assert.equal(result.proposal, null);
});

test("engine: EN ask-first template + 'non' gives deterministic EN decline (stored ask-first language)", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "unused", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });
  const history = [{
    role: "assistant",
    content: 'I noticed you mentioned: "parking is behind the building". Want me to save that as a note?',
    metadata: { kind: "note_ask_first" },
  }];
  const result = await runOrganizerAssistantTurn("non", history, BASE_CTX);
  assert.equal(providerCalled, false);
  assert.equal(result.text, "Okay, I won't save that.");
  assert.equal(result.refusalReason, "note_ask_first_declined");
  assert.equal(result.proposal, null);
});

test("engine: 'oui' confirms FR ask-first context with localized FR confirmation text", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "unused", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });
  const history = [{
    role: "assistant",
    content: buildAskFirstText("le parking est derrière le bâtiment", "fr"),
    metadata: { kind: "note_ask_first" },
  }];
  const result = await runOrganizerAssistantTurn("oui", history, BASE_CTX);
  assert.equal(providerCalled, false);
  assert.ok(result.proposal, "oui must confirm and create proposal");
  assert.equal(result.proposal.actionType, "save_knowledge_note");
  assert.match(result.text, /^J'ai préparé une proposition pour : /);
  assert.match(result.text, /Veuillez vérifier les détails ci-dessous et confirmer ou ignorer le changement\.$/);
});

test("engine: 'yes' confirms EN ask-first context with identical English confirmation text", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "unused", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });
  const history = [{
    role: "assistant",
    content: 'I noticed you mentioned: "parking is behind the building". Want me to save that as a note?',
    metadata: { kind: "note_ask_first" },
  }];
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);
  assert.equal(providerCalled, false);
  assert.ok(result.proposal);
  assert.match(result.text, /^I have drafted a proposal for: /);
  assert.match(result.text, /Please review the details below and confirm or dismiss the change\.$/);
});

test("engine: bare 'no' without valid ask-first marker reaches the model", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "model reply", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });
  const history = [{
    role: "assistant",
    content: 'I noticed you mentioned: "parking is behind the building". Want me to save that as a note?',
    // missing metadata.kind marker
  }];
  const result = await runOrganizerAssistantTurn("no", history, BASE_CTX);
  assert.equal(providerCalled, true);
  assert.notEqual(result.refusalReason, "note_ask_first_declined");
});

test("engine: bare 'non' without valid ask-first context reaches the model", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "model reply", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });
  const result = await runOrganizerAssistantTurn("non", [], BASE_CTX);
  assert.equal(providerCalled, true);
  assert.notEqual(result.refusalReason, "note_ask_first_declined");
});
