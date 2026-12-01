/**
 * lib/ai/__tests__/ask-first-note.test.cjs
 *
 * Commit 15a: one-candidate ask-first conversational knowledge capture. The
 * owner states a business fact naturally ("we close on Sundays", "parking
 * is behind the building") with no "Save a note:" directive; the engine
 * asks "want me to save that as a note?" and only acts on an exact "yes"
 * immediately following its OWN server-built reply.
 *
 * Covers (per the Gate 1 report, its addendum, and both Gate 2 approvals):
 *   A. Pure unit tests for lib/ai/conversational-note.ts's exported
 *      functions in isolation.
 *   B. Anchored-template recovery: exact round-trip, and rejection of a
 *      near-miss paraphrase (a model could never recover from this).
 *   C. Engine-level tests through runOrganizerAssistantTurn, with a fake
 *      provider and a fake database (no network, no real model, no real
 *      DB) -- immediacy, provenance-marker enforcement, the three re-run
 *      checks at confirm time, quote-character exclusion, the hours/time
 *      carve-out boundary, and the provider-side metadata strip.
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
  isDeclarativeStatement,
  hasExplicitTime,
  detectAskFirstNoteCandidate,
  containsQuoteChar,
  buildAskFirstText,
  recoverAskFirstCandidate,
  isNarrowYes,
} = require("@/lib/ai/conversational-note.ts");

// ── A. Pure unit tests ───────────────────────────────────────────────────

test("isDeclarativeStatement: positive cases (subject-prefix or copula present)", () => {
  const trueCases = [
    "we close on Sundays",
    "we're closed on holidays",
    "our policy is no refunds",
    "the business is closed on Mondays",
    "it's closed on Mondays",
    "parking is behind the building",
    "the deposit was $200 last month",
  ];
  for (const t of trueCases) {
    assert.equal(isDeclarativeStatement(t), true, `isDeclarativeStatement("${t}") must be true`);
  }
});

test("isDeclarativeStatement: negative cases -- ordinary requests/commands/affirmations with no subject-plus-state shape must never count, with no verb list to maintain", () => {
  const falseCases = [
    "",
    "yes",
    "yes i want to open it so assist me",
    "give me a summary",
    "apply a promo and mark both items sold out",
    "mark the burger sold out",
    "close on sundays",
    "closed on sundays",
    "please set our hours to 9 to 5",
  ];
  for (const t of falseCases) {
    assert.equal(isDeclarativeStatement(t), false, `isDeclarativeStatement("${t}") must be false`);
  }
});

test("hasExplicitTime: true only when a concrete time/clock value is present", () => {
  assert.equal(hasExplicitTime("we close at 6pm on Sundays"), true);
  assert.equal(hasExplicitTime("we open at 09:00"), true);
  assert.equal(hasExplicitTime("we close at noon"), true);
  assert.equal(hasExplicitTime("we close on Sundays"), false);
  assert.equal(hasExplicitTime("parking is behind the building"), false);
});

test("detectAskFirstNoteCandidate: accepts genuine declarative statements, rejects everything else (empty, question, note command, non-declarative)", () => {
  assert.equal(detectAskFirstNoteCandidate("we close on Sundays"), "we close on Sundays");
  assert.equal(
    detectAskFirstNoteCandidate("parking is behind the building"),
    "parking is behind the building"
  );
  assert.equal(detectAskFirstNoteCandidate(""), null);
  assert.equal(detectAskFirstNoteCandidate("   "), null);
  assert.equal(detectAskFirstNoteCandidate("What are our hours?"), null);
  assert.equal(detectAskFirstNoteCandidate("Remember that we close on Sundays"), null, "explicit note command, unchanged model path");
  assert.equal(detectAskFirstNoteCandidate("yes"), null, "bare affirmation is not a candidate");
  assert.equal(detectAskFirstNoteCandidate("give me a summary"), null, "an ordinary request is not a candidate");
  assert.equal(
    detectAskFirstNoteCandidate("apply a promo and mark both items sold out"),
    null,
    "a multi-action instruction is not a candidate"
  );
  assert.equal(detectAskFirstNoteCandidate("close on sundays"), null, "an imperative hours phrase is not a candidate");
});

test("containsQuoteChar: true for straight and curly double quotes, false otherwise (apostrophes do not count)", () => {
  assert.equal(containsQuoteChar('the owner said "no dogs"'), true);
  assert.equal(containsQuoteChar("the owner said “no dogs”"), true);
  assert.equal(containsQuoteChar("we're closed on holidays"), false);
  assert.equal(containsQuoteChar("parking is behind the building"), false);
});

test("isNarrowYes: exact matches only (en/fr), case/punctuation-insensitive; anything else is not a yes", () => {
  for (const y of ["yes", "Yes", "YEAH", "yep.", "yup!", "sure", "ok", "okay", "oui", "ouais", "d'accord"]) {
    assert.equal(isNarrowYes(y), true, `isNarrowYes("${y}") must be true`);
  }
  for (const n of ["no", "yes please save it", "yes.", "not now", "", "maybe", "yes i guess so"]) {
    if (n === "yes.") continue; // trailing punctuation IS stripped -- "yes." is a valid yes
    assert.equal(isNarrowYes(n), false, `isNarrowYes("${n}") must be false`);
  }
  assert.equal(isNarrowYes("yes."), true, "trailing punctuation is stripped before matching");
});

// ── B. Anchored-template recovery: exact round-trip, and rejection of a
//      near-miss paraphrase (a model could never recover from this) ────────

test("buildAskFirstText / recoverAskFirstCandidate: exact round-trip, en and fr", () => {
  const candidate = "we close on Sundays";
  const en = buildAskFirstText(candidate, "en");
  assert.equal(recoverAskFirstCandidate(en), candidate);

  const fr = buildAskFirstText(candidate, "fr");
  assert.equal(recoverAskFirstCandidate(fr), candidate);
});

test("recoverAskFirstCandidate: a near-miss paraphrase of the server template fails the anchored match entirely", () => {
  const candidate = "we close on Sundays";
  const exact = buildAskFirstText(candidate, "en");
  const paraphrase = exact.replace("I noticed you mentioned:", "I noticed that you mentioned:");
  assert.notEqual(paraphrase, exact);
  assert.equal(recoverAskFirstCandidate(paraphrase), null);
  assert.equal(recoverAskFirstCandidate("Sure, want me to save that as a note?"), null);
  assert.equal(recoverAskFirstCandidate(""), null);
});

// ── C. Engine-level tests through runOrganizerAssistantTurn, fake provider
//      and fake database (same harness shape as note-routing.test.cjs) ──────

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
});

function noteInserts() {
  return dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals");
}

test("engine: 'we close on Sundays' is diverted to the ask-first reply, zero provider calls, no proposal stored", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const result = await runOrganizerAssistantTurn("we close on Sundays", [], BASE_CTX);

  assert.equal(providerCalled, false, "ask-first detection must be deterministic, no model call");
  assert.equal(result.proposal, null);
  assert.equal(noteInserts().length, 0);
  assert.equal(
    result.text,
    'I noticed you mentioned: "we close on Sundays". Want me to save that as a note?'
  );
});

test("engine: 'close on sundays' (imperative) is unaffected -- still the deterministic hours shortcut, no ask-first text", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const result = await runOrganizerAssistantTurn("close on sundays", [], BASE_CTX);

  assert.equal(providerCalled, false);
  assert.ok(result.proposal, "an hours proposal must still be drafted deterministically");
  const hoursInserts = dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals");
  assert.equal(hoursInserts.length, 1);
  assert.equal(hoursInserts[0].payload.action_type, "store_hours_update");
});

test("engine: 'we are open from 9am to 6pm on Sundays' (explicit time) is unaffected -- still the deterministic hours shortcut, no ask-first text", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const result = await runOrganizerAssistantTurn("we are open from 9am to 6pm on Sundays", [], BASE_CTX);

  assert.equal(providerCalled, false);
  assert.ok(result.proposal, "an hours proposal must still be drafted deterministically");
  const hoursInserts = dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals");
  assert.equal(hoursInserts.length, 1);
  assert.equal(hoursInserts[0].payload.action_type, "store_hours_update");
});

test("engine: a valid immediate 'yes' (role assistant + metadata marker + exact template) creates exactly one note proposal from the recovered candidate, verbatim", async () => {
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
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(providerCalled, false, "a valid ask-first confirmation must never reach the model");
  assert.equal(noteInserts().length, 1);
  assert.equal(noteInserts()[0].payload.action_type, "save_knowledge_note");
  assert.equal(noteInserts()[0].payload.parameters.body, "parking is behind the building");
  assert.ok(result.proposal);
  assert.equal(result.proposal.actionType, "save_knowledge_note");
});

test("engine: identical template wording but NO provenance marker does not enable a 'yes' -- falls through to the model, no proposal", async () => {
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
      // no metadata at all -- e.g. a model that happened to produce this exact wording on its own
    },
  ];
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(providerCalled, true, "without the marker, 'yes' must fall through to the normal path");
  assert.equal(noteInserts().length, 0);
  assert.equal(result.proposal, null);
});

test("engine: identical template wording AND the marker, but role is 'user' not 'assistant', does not enable a 'yes'", async () => {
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
      role: "user",
      content: 'I noticed you mentioned: "parking is behind the building". Want me to save that as a note?',
      metadata: { kind: "note_ask_first" },
    },
  ];
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(providerCalled, true);
  assert.equal(noteInserts().length, 0);
  assert.equal(result.proposal, null);
});

test("engine: the marker with a wrong/garbage kind value does not enable a 'yes'", async () => {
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
      metadata: { kind: "something_else" },
    },
  ];
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(providerCalled, true);
  assert.equal(noteInserts().length, 0);
  assert.equal(result.proposal, null);
});

test("engine: a 'yes' that is NOT immediately after the ask-first reply (another message sits between) falls through to the normal path", async () => {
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
    { role: "user", content: "actually never mind, something else" },
  ];
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(providerCalled, true, "a non-immediate 'yes' must fall through to the model");
  assert.equal(noteInserts().length, 0);
  assert.equal(result.proposal, null);
});

test("engine: a reply other than the narrow yes-list (even a valid ask-first context) cancels silently and falls through to the normal path", async () => {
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

  assert.equal(providerCalled, true);
  assert.equal(noteInserts().length, 0);
  assert.equal(result.proposal, null);
});

// ── The three re-run checks at confirm time: empty-content, forbidden
//    intent, and the 2000-character limit, each independently, on a
//    recovered candidate that already passed role + marker + template ──────

test("engine: re-run empty-content guard -- a recovered candidate with no real content is refused, no proposal stored", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    {
      role: "assistant",
      content: 'I noticed you mentioned: "it". Want me to save that as a note?',
      metadata: { kind: "note_ask_first" },
    },
  ];
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(result.refusalReason, "note_ask_first_empty");
  assert.equal(noteInserts().length, 0);
  assert.equal(result.proposal, null);
});

test("engine: re-run forbidden-intent guard -- a recovered candidate matching a forbidden action is refused, no proposal stored", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    {
      role: "assistant",
      content: 'I noticed you mentioned: "delete all orders". Want me to save that as a note?',
      metadata: { kind: "note_ask_first" },
    },
  ];
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(result.refusalReason, "forbidden_action");
  assert.equal(noteInserts().length, 0);
  assert.equal(result.proposal, null);
});

test("engine: re-run the 2000-character limit -- a recovered candidate over the limit is refused, no proposal stored", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const longCandidate = "x".repeat(2001);
  const history = [
    {
      role: "assistant",
      content: `I noticed you mentioned: "${longCandidate}". Want me to save that as a note?`,
      metadata: { kind: "note_ask_first" },
    },
  ];
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(result.refusalReason, "note_ask_first_too_long");
  assert.equal(noteInserts().length, 0);
  assert.equal(result.proposal, null);
});

// ── Quote-character exclusion: a candidate containing the template's own
//    delimiter is never offered as an ask-first candidate at all ──────────

test("engine: a declarative statement containing a quote character is never offered as an ask-first candidate -- falls through to the model instead", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "Understood.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn('the owner said "no dogs" at the door', [], BASE_CTX);

  assert.equal(providerCalled, true, "a quote-containing candidate must never be offered -- falls through");
  assert.equal(noteInserts().length, 0);
  assert.notEqual(result.refusalReason, "note_ask_first");
});

// ── Provider-side metadata strip: metadata must never reach the provider ──

test("engine: history metadata is stripped before the provider's message array -- the provider never sees a 'metadata' field on any message", async () => {
  resetState();
  let capturedMessages = null;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async (messages) => {
      capturedMessages = messages;
      return { text: "Understood.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    {
      role: "assistant",
      content: 'I noticed you mentioned: "parking is behind the building". Want me to save that as a note?',
      metadata: { kind: "note_ask_first" },
    },
    { role: "user", content: "actually, what are our busiest hours?" },
  ];
  await runOrganizerAssistantTurn("what are our busiest hours?", history, BASE_CTX);

  assert.ok(capturedMessages, "the provider must have been called");
  for (const msg of capturedMessages) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(msg, "metadata"),
      false,
      `provider message must not carry a 'metadata' field: ${JSON.stringify(msg)}`
    );
  }
});
