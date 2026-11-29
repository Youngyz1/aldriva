/**
 * lib/ai/__tests__/ask-first-note-list.test.cjs
 *
 * Commit 15b: one owner message may contain several statements. The
 * engine asks once with a numbered list; "yes"/"oui" drafts one proposal
 * per statement; "no"/"non" declines all. Strictly additive -- the
 * single-candidate 15a/15a-fix path (lib/ai/__tests__/ask-first-note.test.cjs,
 * ask-first-note-fix.test.cjs) is untouched and must behave byte-identically
 * for any message that splits into exactly one raw segment.
 *
 * Covers: the splitter; single-segment byte-identical to 15a; 2-5
 * candidates (EN + FR via history); the 5-candidate cap (6th -> model);
 * every per-segment exclusion reason (request/question/quote/hours-shaped)
 * causing a whole-message fallthrough; a "yes" with one failing candidate
 * (partial success); a "yes" with a global kill-switch block mid-loop; an
 * all-fail "yes"; "no"/"non" on a list context; kind/template cross-
 * mismatch (both directions, must recover nothing); two characterization
 * tests documenting TODAY'S actual (unchanged) behavior for hours-shaped
 * text that never reaches the splitter because it never produces more
 * than one raw segment; and that additional_proposal_ids is persisted on
 * the stored message row.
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
  splitIntoNoteSegments,
  detectAskFirstCandidates,
  buildAskFirstText,
  buildAskFirstListText,
  recoverAskFirstCandidate,
  recoverAskFirstListCandidates,
  recoverAskFirstListLocale,
} = require("@/lib/ai/conversational-note.ts");

// ── A. Splitter (pure unit) ─────────────────────────────────────────────

test("splitIntoNoteSegments: splits on sentence/newline/semicolon, not on abbreviations, 'and', or commas", () => {
  assert.deepEqual(
    splitIntoNoteSegments("We close on Sundays. We open late on Fridays."),
    ["We close on Sundays.", "We open late on Fridays."]
  );
  assert.deepEqual(
    splitIntoNoteSegments("Parking is behind the building; staff park on the street."),
    ["Parking is behind the building", "staff park on the street."]
  );
  assert.deepEqual(
    splitIntoNoteSegments("We close on Sundays\nWe open late on Fridays"),
    ["We close on Sundays", "We open late on Fridays"]
  );
  // Abbreviation / time -- no false split (lowercase after the period).
  assert.deepEqual(
    splitIntoNoteSegments("we close at 6 p.m. on Sundays"),
    ["we close at 6 p.m. on Sundays"]
  );
  // "and" and commas are never split points.
  assert.deepEqual(
    splitIntoNoteSegments("parking is behind the building and marked with a sign, near the loading dock"),
    ["parking is behind the building and marked with a sign, near the loading dock"]
  );
  // All-lowercase continuation after a period -- documented gap, no split.
  assert.deepEqual(
    splitIntoNoteSegments("we close on sundays. we open late on fridays"),
    ["we close on sundays. we open late on fridays"]
  );
});

// ── B. detectAskFirstCandidates: single-segment byte-identical to 15a ──

test("detectAskFirstCandidates: a genuinely single-segment message returns 'single' with the exact 15a candidate", () => {
  const r1 = detectAskFirstCandidates("we close on Sundays");
  assert.deepEqual(r1, { kind: "single", candidate: "we close on Sundays" });

  const r2 = detectAskFirstCandidates("parking is behind the building");
  assert.deepEqual(r2, { kind: "single", candidate: "parking is behind the building" });

  // The ask-first TEXT produced from this candidate is the exact, unmodified
  // 15a single-candidate template -- not a new/different wording.
  assert.equal(
    buildAskFirstText(r1.candidate, "en"),
    'I noticed you mentioned: "we close on Sundays". Want me to save that as a note?'
  );
});

// ── C. 2-5 candidates ────────────────────────────────────────────────────

test("detectAskFirstCandidates: 2 candidates, every per-segment check applied", () => {
  const r = detectAskFirstCandidates(
    "parking is behind the building; our wifi password is on the receipt"
  );
  assert.deepEqual(r, {
    kind: "list",
    candidates: ["parking is behind the building", "our wifi password is on the receipt"],
  });
});

test("detectAskFirstCandidates: exactly 5 candidates is accepted (at the cap)", () => {
  const msg =
    "Our wifi password is on the receipt. Our deposit is $200. We do not accept checks. Our delivery fee is $5. Our policy is no refunds.";
  const r = detectAskFirstCandidates(msg);
  assert.equal(r.kind, "list");
  assert.equal(r.candidates.length, 5);
});

// ── D. Cap: 6 candidates -> model, no truncation ────────────────────────

test("detectAskFirstCandidates: 6 candidates exceeds the cap -> 'none' (model), never truncated to 5", () => {
  const msg =
    "Our wifi password is on the receipt. Our deposit is $200. We do not accept checks. Our delivery fee is $5. Our policy is no refunds. Our parking is free on weekends.";
  assert.deepEqual(detectAskFirstCandidates(msg), { kind: "none" });
});

// ── E. Mixed segments: request / question / quote / hours-shaped -------

test("detectAskFirstCandidates: a request segment anywhere -> whole message 'none' (model)", () => {
  assert.deepEqual(
    detectAskFirstCandidates("We close on Sundays. Please update our hours page."),
    { kind: "none" }
  );
});

test("detectAskFirstCandidates: a question segment anywhere -> whole message 'none' (model)", () => {
  assert.deepEqual(
    detectAskFirstCandidates("We close on Sundays. What time do we open?"),
    { kind: "none" }
  );
});

test("detectAskFirstCandidates: a quote-containing segment anywhere -> whole message 'none' (model)", () => {
  assert.deepEqual(
    detectAskFirstCandidates('We close on Sundays. The sign says "no dogs".'),
    { kind: "none" }
  );
});

test("detectAskFirstCandidates: an hours-shaped segment (declarative, no explicit time) anywhere -> whole message 'none' (model), per decision 3", () => {
  assert.deepEqual(
    detectAskFirstCandidates("We close on Sundays. Parking is behind the building."),
    { kind: "none" }
  );
});

test("detectAskFirstCandidates: 'We close on Sundays. Thanks!' -> 'none' (model) -- a filler segment fails isDeclarativeStatement", () => {
  assert.deepEqual(detectAskFirstCandidates("We close on Sundays. Thanks!"), { kind: "none" });
});

// ── F. Kind/template cross-recovery: must be null both directions -------

test("cross-recovery: a list-template text is never recovered by the single recovery function, and vice versa", () => {
  const listText = buildAskFirstListText(["we close on Sundays", "parking is behind the building"], "en");
  const singleText = buildAskFirstText("we close on Sundays", "en");

  assert.equal(recoverAskFirstCandidate(listText), null, "single recovery must reject a list-template text");
  assert.equal(recoverAskFirstListCandidates(singleText), null, "list recovery must reject a single-template text");

  // Round trip sanity: each function DOES recover its own template.
  assert.deepEqual(recoverAskFirstListCandidates(listText), [
    "we close on Sundays",
    "parking is behind the building",
  ]);
  assert.equal(recoverAskFirstCandidate(singleText), "we close on Sundays");
});

// ── G. Engine-level tests, fake provider + fake database ───────────────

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
    this._inserted = { id: `${this.table}-${dbCalls.length}`, ...payload };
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
const { t: messagesT } = require("@/lib/ai/messages");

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

function assistantListHistory(candidates, locale) {
  return [
    {
      role: "assistant",
      content: buildAskFirstListText(candidates, locale),
      metadata: { kind: "note_ask_first_list" },
    },
  ];
}

test("engine: 2-candidate message is diverted to the ask-first LIST reply, zero provider calls, no proposal stored", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const result = await runOrganizerAssistantTurn(
    "parking is behind the building; our wifi password is on the receipt",
    [],
    BASE_CTX
  );

  assert.equal(providerCalled, false);
  assert.equal(result.proposal, null);
  assert.equal(noteInserts().length, 0);
  assert.equal(result.refusalReason, "note_ask_first_list");
  assert.equal(
    result.text,
    'I noticed you mentioned a few things:\n1. "parking is behind the building"\n2. "our wifi password is on the receipt"\nWant me to save these as notes?'
  );
});

test("engine: 'yes' on a valid EN list context creates one proposal per candidate, proposal=first, additionalProposals=rest", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "unused", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });

  const candidates = ["parking is behind the building", "our wifi password is on the receipt"];
  const history = assistantListHistory(candidates, "en");
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(providerCalled, false);
  assert.equal(noteInserts().length, 2);
  assert.ok(result.proposal, "first success must be in .proposal");
  assert.equal(result.proposal.actionType, "save_knowledge_note");
  assert.equal(result.proposal.parameters.body, candidates[0]);
  assert.ok(Array.isArray(result.additionalProposals));
  assert.equal(result.additionalProposals.length, 1);
  assert.equal(result.additionalProposals[0].parameters.body, candidates[1]);
  assert.equal(result.toolStepsCount, 2, "toolStepsCount = propose calls attempted");
  assert.equal(result.refusalReason, undefined);
  assert.match(result.text, /^I have drafted 2 proposals\./);
});

test("engine: 'oui' on a valid FR list context (via history) creates proposals with French result text", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const candidates = ["nous fermons le dimanche", "le wifi est gratuit"];
  const history = assistantListHistory(candidates, "fr");
  const result = await runOrganizerAssistantTurn("oui", history, BASE_CTX);

  assert.equal(noteInserts().length, 2);
  assert.ok(result.proposal);
  assert.equal(result.proposal.parameters.body, candidates[0]);
  assert.equal(result.additionalProposals.length, 1);
  assert.equal(result.additionalProposals[0].parameters.body, candidates[1]);
  assert.match(result.text, /^J'ai préparé 2 propositions\./);
});

test("engine: 'yes' with one failing candidate (too long) -> partial success, 1 proposal created, 1 reported as failed", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const tooLong = "x".repeat(2001); // over MAX_OWNER_MESSAGE_LENGTH (2000) -- the engine's own re-run check
  const candidates = ["parking is behind the building", tooLong];
  const history = assistantListHistory(candidates, "en");
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(noteInserts().length, 1);
  assert.ok(result.proposal);
  assert.equal(result.proposal.parameters.body, candidates[0]);
  assert.equal(result.additionalProposals, undefined, "no second success to report");
  assert.equal(result.toolStepsCount, 1, "only the real attempt counts -- the too-long candidate is never attempted");
  assert.match(result.text, /^I have drafted 1 of 2 proposals\./);
  assert.match(result.text, /Couldn't save:/);
  assert.match(result.text, /too long/);
});

test("engine: 'yes' with a global kill-switch block mid-loop aborts remaining candidates, keeps and reports the success before it", async () => {
  resetState();
  // Query order: 1-2 = the engine's own "all" kill-switch gate (step 2b,
  // runs before this loop, unrelated to this test) -- unblocked. 3-4 =
  // candidate 1's assertWritesAllowed -- unblocked. 5-6 = candidate 2's
  // assertWritesAllowed onward -- blocked. Same precedent as the existing
  // single free-write kill-switch test ("a change that already happened
  // this turn is reported, never silently dropped").
  mockKillSwitchQueue = (scope, count) =>
    count > 4 ? [{ organizer_id: scope === "global" ? null : TENANT_ID, mode: "writes" }] : [];
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const candidates = ["parking is behind the building", "our wifi password is on the receipt", "our deposit is $200"];
  const history = assistantListHistory(candidates, "en");
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(noteInserts().length, 1, "only candidate 1 was ever inserted -- the loop aborted before candidate 2");
  assert.ok(result.proposal, "the proposal that succeeded first must still be returned");
  assert.equal(result.proposal.parameters.body, candidates[0]);
  assert.equal(result.additionalProposals, undefined);
  assert.equal(result.refusalReason, "writes_blocked");
  assert.ok(result.text.includes(messagesT("ai_writes_paused", "en")), "the kill-switch text must be appended verbatim");
});

test("engine: 'yes' where every candidate fails -> all-fail wording, proposal null, zero inserts", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  // "it" is an empty-content clause (note-command.ts's EMPTY_CLAUSE_WORDS);
  // "delete all orders" matches the forbidden-intent gate.
  const candidates = ["it", "delete all orders"];
  const history = assistantListHistory(candidates, "en");
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(noteInserts().length, 0);
  assert.equal(result.proposal, null);
  assert.equal(result.additionalProposals, undefined);
  assert.equal(result.toolStepsCount, 0, "neither candidate was ever attempted -- both failed their pre-checks");
  assert.equal(result.refusalReason, "note_ask_first_list_all_failed");
  assert.match(result.text, /^I couldn't save any of these as notes\./);
  assert.match(result.text, /left nothing to save/);
  assert.match(result.text, /restricted content/);
});

test("engine: 'no' on a valid list context declines all, zero provider calls, zero inserts (reuses the 15a-fix decline)", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "unused", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });

  const history = assistantListHistory(["parking is behind the building", "our wifi password is on the receipt"], "en");
  const result = await runOrganizerAssistantTurn("no", history, BASE_CTX);

  assert.equal(providerCalled, false);
  assert.equal(result.text, "Okay, I won't save that.");
  assert.equal(result.proposal, null);
  assert.equal(result.refusalReason, "note_ask_first_declined");
  assert.equal(noteInserts().length, 0);
});

test("engine: 'non' on a valid FR list context declines all in French", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const history = assistantListHistory(["nous fermons le dimanche", "le wifi est gratuit"], "fr");
  const result = await runOrganizerAssistantTurn("non", history, BASE_CTX);

  assert.equal(result.text, "D'accord, je ne l'enregistrerai pas.");
  assert.equal(result.proposal, null);
  assert.equal(result.refusalReason, "note_ask_first_declined");
  assert.equal(noteInserts().length, 0);
});

test("engine: kind/template mismatch in both directions recovers nothing, falls through to the model", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "unused", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });

  // kind says "list" but the stored content is the SINGLE template.
  const mismatchA = [
    {
      role: "assistant",
      content: 'I noticed you mentioned: "parking is behind the building". Want me to save that as a note?',
      metadata: { kind: "note_ask_first_list" },
    },
  ];
  const resultA = await runOrganizerAssistantTurn("yes", mismatchA, BASE_CTX);
  assert.equal(providerCalled, true, "mismatch A must fall through to the model");
  assert.equal(resultA.proposal, null);
  assert.equal(noteInserts().length, 0);

  providerCalled = false;
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "unused", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });

  // kind says "single" but the stored content is the LIST template.
  const mismatchB = [
    {
      role: "assistant",
      content: buildAskFirstListText(["parking is behind the building", "our wifi password is on the receipt"], "en"),
      metadata: { kind: "note_ask_first" },
    },
  ];
  const resultB = await runOrganizerAssistantTurn("yes", mismatchB, BASE_CTX);
  assert.equal(providerCalled, true, "mismatch B must fall through to the model");
  assert.equal(resultB.proposal, null);
  assert.equal(noteInserts().length, 0);
});

// ── H. Characterization tests: TODAY'S actual (unchanged) behavior for
//      hours-shaped text that never reaches the splitter as 2+ segments
//      (lowercase continuation -> one raw segment -> the untouched,
//      pre-15b pipeline runs on the WHOLE combined string, exactly as
//      it already did before this commit). Decision 3: the 4b hours gate
//      and carve-out are NOT changed by 15b. ─────────────────────────────

test("characterization: 'we close on Sundays. parking is behind the building' -- no explicit time, the hours carve-out diverts the WHOLE string to a SINGLE ask-first candidate (not a list, not the hours tool)", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const msg = "we close on Sundays. parking is behind the building";
  const result = await runOrganizerAssistantTurn(msg, [], BASE_CTX);

  assert.equal(providerCalled, false);
  assert.equal(result.proposal, null);
  assert.equal(noteInserts().length, 0);
  assert.equal(result.refusalReason, "note_ask_first");
  assert.equal(
    result.text,
    'I noticed you mentioned: "we close on Sundays. parking is behind the building". Want me to save that as a note?',
    "today's actual behavior: the ENTIRE two-clause message is quoted as one single candidate, 'parking' never becomes its own candidate"
  );
});

test("characterization: 'we close at 6pm on Sundays. parking is behind the building' -- explicit time means NO carve-out diversion, so the deterministic hours tool fires on the WHOLE string; it cannot derive an open time and asks a clarifying question, silently dropping the parking fact", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const msg = "we close at 6pm on Sundays. parking is behind the building";
  const result = await runOrganizerAssistantTurn(msg, [], BASE_CTX);

  assert.equal(providerCalled, false, "the deterministic hours tool handles this, never the model");
  assert.equal(result.proposal, null, "no proposal -- the parser could not complete the instruction");
  assert.equal(noteInserts().length, 0);
  assert.equal(result.refusalReason, "hours_intent");
  assert.equal(
    result.text,
    'What time should Sunday be open? For example, "9am to 5pm".',
    "today's actual behavior: the clarifying question about OPEN time is all that's returned; 'parking is behind the building' is silently dropped -- never offered as a note, never reaches the model"
  );
});

// ── I. additional_proposal_ids persisted on the stored message row ──────

test("sendOrganizerMessageAction: additional_proposal_ids is stored on the outbound message row, so a future rehydration feature has the data to reconstruct every card", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const authModule = require("@/lib/auth");
  const entityAuthModule = require("@/lib/entity-auth");
  const killSwitchModule = require("@/lib/ai/kill-switch");
  const rateLimitModule = require("@/lib/ai/ai-rate-limit");
  const localeModule = require("@/lib/ai/locale");
  const messagesModule = require("@/lib/ai/messages");

  const originals = {
    getCurrentUser: authModule.getCurrentUser,
    getEntityRole: entityAuthModule.getEntityRole,
    getKillSwitchState: killSwitchModule.getKillSwitchState,
    checkChatRateLimit: rateLimitModule.checkChatRateLimit,
    resolveAiLocale: localeModule.resolveAiLocale,
    t: messagesModule.t,
  };

  const messageInserts = [];
  const fakeAdmin = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        limit() { return this; },
        insert(payload) {
          if (table === "messages") messageInserts.push(payload);
          this._inserted = Array.isArray(payload) ? payload[0] : payload;
          return this;
        },
        single() {
          if (table === "conversations") return Promise.resolve({ data: { id: "conv-list-1" }, error: null });
          return Promise.resolve({ data: this._inserted ? { id: "msg-1", ...this._inserted } : null, error: null });
        },
        maybeSingle() {
          return Promise.resolve({ data: null, error: null });
        },
        then(resolve, reject) {
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
    },
  };

  authModule.getCurrentUser = async () => ({ id: "user-1" });
  entityAuthModule.getEntityRole = async () => "owner";
  adminModule.createSupabaseAdmin = () => fakeAdmin;
  killSwitchModule.getKillSwitchState = async () => ({ blocked: false });
  rateLimitModule.checkChatRateLimit = async () => "allowed";
  localeModule.resolveAiLocale = async () => "en";
  messagesModule.t = (key) => key;

  const engineModule = require("@/lib/ai/organizer-assistant-engine");
  const originalRun = engineModule.runOrganizerAssistantTurn;
  engineModule.runOrganizerAssistantTurn = async () => ({
    text: "I have drafted 2 proposals. Please review the details below and confirm or dismiss each change.",
    proposal: { proposalId: "p-1", actionType: "save_knowledge_note", title: "t1", description: "d1", parameters: {}, requiredRole: "manager", status: "pending", expiresAt: "x" },
    additionalProposals: [
      { proposalId: "p-2", actionType: "save_knowledge_note", title: "t2", description: "d2", parameters: {}, requiredRole: "manager", status: "pending", expiresAt: "x" },
    ],
    toolStepsCount: 2,
  });

  try {
    const actionPath = path.join(ROOT, "lib", "actions", "organizer-ai.ts");
    delete require.cache[require.resolve(actionPath)];
    const { sendOrganizerMessageAction } = require(actionPath);

    const result = await sendOrganizerMessageAction("org-list-1", "parking is behind the building; our wifi password is on the receipt", "conv-list-1");

    assert.equal(result.ok, true);
    assert.ok(result.proposal);
    assert.equal(result.additionalProposals.length, 1);

    const outbound = messageInserts.find((m) => m.sender_type === "ai");
    assert.ok(outbound, "the assistant reply must have been inserted");
    assert.deepEqual(
      outbound.metadata.additional_proposal_ids,
      ["p-2"],
      "additional_proposal_ids must carry every proposalId beyond the first"
    );
    assert.equal(outbound.metadata.proposal_id, "p-1", "proposal_id keeps its existing single-value meaning, unchanged");
  } finally {
    authModule.getCurrentUser = originals.getCurrentUser;
    entityAuthModule.getEntityRole = originals.getEntityRole;
    killSwitchModule.getKillSwitchState = originals.getKillSwitchState;
    rateLimitModule.checkChatRateLimit = originals.checkChatRateLimit;
    localeModule.resolveAiLocale = originals.resolveAiLocale;
    messagesModule.t = originals.t;
    engineModule.runOrganizerAssistantTurn = originalRun;
    adminModule.createSupabaseAdmin = () => ({ from: (table) => new FakeQueryBuilder(table) });
  }
});
