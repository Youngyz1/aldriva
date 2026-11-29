/**
 * lib/ai/__tests__/note-routing.test.cjs
 *
 * An explicit "save/add/create a note", "remember that ...", "note that ...",
 * etc. command (English or French) must never be hijacked by the
 * deterministic store-hours shortcut, in any of the three places that
 * shortcut is decided:
 *   1. mightBeHoursEdit (lib/ai/organizer-hours-intent.ts) -- the engine's
 *      pre-check, before the model is ever called.
 *   2. parseHoursIntent (lib/ai/organizer-hours-intent.ts) -- the real
 *      parser proposeStoreHours calls, also reachable if the model itself
 *      decides to call proposeStoreHours.
 *   3. The owner's PRIOR message, when it is itself a note command, must
 *      never be used as hours context to resolve a bare follow-up like
 *      "yes" into an hours proposal.
 *
 * The classifier behind all three (isNoteCommand, lib/ai/note-command.ts) is
 * also shared by the knowledge-note tool's own instruction guard
 * (isQuestionOrNonInstruction / extractOwnerWordsForNote in
 * organizer-knowledge-shared.ts) so a note command is recognized consistently
 * everywhere, and is additive there: every message the existing narrower
 * regex already accepted is still accepted (verified below); the shared
 * classifier only extends acceptance to forms it did not cover (lead-ins
 * beyond please/can you, create/make/write, and French).
 *
 * Root-cause reference: lib/ai/organizer-hours-intent.ts's EDIT_VERB_RE
 * includes "save"/"store"/"make"/"put", so a note command starting with
 * "Save a note: ..." was being matched as an hours-edit attempt before the
 * note tool was ever reached (see C:\Users\Youngyz\port-report-routing.txt
 * for the full diagnosis this fix is based on).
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

const { isNoteCommand, extractNoteCommandWords } = require("@/lib/ai/note-command.ts");
const { mightBeHoursEdit, parseHoursIntent } = require("@/lib/ai/organizer-hours-intent.ts");
const {
  isQuestionOrNonInstruction,
  extractOwnerWordsForNote,
} = require("@/lib/ai/organizer-knowledge-shared.ts");

const ALL_OPEN = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

// ── 1. The 11 diagnosis messages: classifier, routing (mightBeHoursEdit), and
//      parser (parseHoursIntent kind) ────────────────────────────────────────

test("note-routing: the 11 diagnosis messages -- classifier, mightBeHoursEdit, and parseHoursIntent kind", () => {
  const cases = [
    // [message, isNoteCommand, mightBeHoursEdit, parseHoursIntent-kind]
    ["yes Save a note: Live test 1, we are closed on December 25.", true, false, "none"],
    ["Save a note: Live test 1B, parking is behind the building.", true, false, "none"],
    ["Save a note: we close at 3pm on Friday for staff training.", true, false, "none"],
    ["Add a note: delivery is free on Sundays.", true, false, "none"],
    ["Enregistre une note : nous sommes fermés le 25 décembre.", true, false, "none"],
    ["close on sundays", false, true, "proposal"],
    ["close Sundays at 6pm", false, true, "ask"],
    // Regression lock: bare "note" (no "that") after "please" is NOT a note
    // command, so this stays routed as an hours attempt, unchanged.
    ["Please note: we close at 6pm on Sunday.", false, true, "ask"],
    // Pre-existing, out-of-scope gap: French genuine hours commands are not
    // recognized by EDIT_VERB_RE/CLOSE_VERB_RE at all (logged, not fixed).
    ["Fermez le dimanche", false, false, "none"],
    ["hi", false, false, "none"],
    ["What are our latest recent orders and their current status?", false, false, "none"],
  ];

  for (const [message, expectIsNote, expectMightBeHoursEdit, expectKind] of cases) {
    assert.equal(isNoteCommand(message), expectIsNote, `isNoteCommand("${message}")`);
    assert.equal(
      mightBeHoursEdit(message, null),
      expectMightBeHoursEdit,
      `mightBeHoursEdit("${message}", null)`
    );
    assert.equal(
      parseHoursIntent(message, null, ALL_OPEN).kind,
      expectKind,
      `parseHoursIntent("${message}", null, ALL_OPEN).kind`
    );
  }
});

// ── 2. The 11 round1 "valid note instruction" fixtures: same three checks ──
//      (these are the fixtures the diagnosis proved were silently hijacked,
//      including two that produced a WRONG hours proposal, not just an
//      error -- "Note that we close every Sunday." / "Remember that we
//      close on Sundays") ───────────────────────────────────────────────────

test("note-routing: the 11 round1 note fixtures no longer reach the hours shortcut", () => {
  const cases = [
    "Save our policy: no returns on custom orders.",
    "Note that we close every Sunday.",
    "Remember that we close on Sundays",
    "Note that the deposit is $200",
    "Record that we require 48 hours notice",
    "Store this rule: no pets",
    "Add a note: we close at 5",
    "Keep in mind that we do not deliver",
    "Please remember that we close at 5",
    "Can you note that we close at 5",
    "Can you please save our policy: no refunds",
  ];

  for (const message of cases) {
    assert.equal(isNoteCommand(message), true, `isNoteCommand("${message}") must be true`);
    assert.equal(mightBeHoursEdit(message, null), false, `mightBeHoursEdit("${message}", null) must be false`);
    assert.equal(
      parseHoursIntent(message, null, ALL_OPEN).kind,
      "none",
      `parseHoursIntent("${message}", null, ALL_OPEN).kind must be "none"`
    );
  }
});

// ── 3. French forms: both tu and vous conjugations, every listed verb/noun,
//      the French lead-ins, and the dedicated note-que/retiens-que/souviens-
//      toi-que/souvenez-vous-que forms ──────────────────────────────────────

test("note-routing: isNoteCommand recognizes every French form (tu and vous, accents optional)", () => {
  const trueCases = [
    "Enregistre une note : nous sommes fermés le 25 décembre.",
    "Enregistrez une note : nous sommes fermés le 25 décembre.",
    "enregistre une note : nous sommes fermes le 25 decembre.", // accents optional
    "Sauvegarde une note : parking est derriere le batiment.",
    "Sauvegardez notre politique : pas de remboursement.",
    "Ajoute une note : la livraison est gratuite le dimanche.",
    "Ajoutez cette règle : pas d'animaux.",
    "Crée une note : nous fermons tot le vendredi.",
    "Créez cette politique : pas de remboursement apres 24h.",
    "Note que nous fermons tot le vendredi.",
    "Retiens que nous fermons le dimanche.",
    "Souviens-toi que nous fermons le dimanche.",
    "Souvenez-vous que nous fermons le dimanche.",
    "oui, enregistre une note : nous sommes fermés le 25 décembre.",
    "d'accord, note que nous sommes fermés le 25 décembre.",
    "s'il te plaît, note que nous fermons tôt.",
    "s'il vous plaît, enregistrez une note : nous fermons tôt.",
  ];
  for (const message of trueCases) {
    assert.equal(isNoteCommand(message), true, `isNoteCommand("${message}") must be true`);
    assert.equal(mightBeHoursEdit(message, null), false, `mightBeHoursEdit("${message}", null) must be false`);
  }
});

// ── 4. Must-not-match cases, exactly as specified ───────────────────────────

test("note-routing: isNoteCommand must NOT match any of the specified non-note forms", () => {
  const falseCases = [
    "Please note: we close at 6pm on Sunday.", // bare "note" directly after "please"
    "Store hours: Monday 9 to 5",
    "Store closes at 6",
    "Save our new hours: Monday 9 to 5",
    "Remember to close at 6",
    "Do you remember that we close Sundays?",
    "By the way, save a note about parking later.", // directive not at the start
  ];
  for (const message of falseCases) {
    assert.equal(isNoteCommand(message), false, `isNoteCommand("${message}") must be false`);
  }
});

// ── 5. lastOwnerMessage note-command guard: a prior note command is never
//      used as hours context, in both mightBeHoursEdit and parseHoursIntent ─

test("note-routing: a note command as lastOwnerMessage is never used to resolve a bare follow-up into hours", () => {
  const noteCommandPrior = "Remember that we close on Sundays";
  assert.equal(mightBeHoursEdit("yes", noteCommandPrior), false);
  assert.equal(parseHoursIntent("yes", noteCommandPrior, ALL_OPEN).kind, "none");

  // Regression lock: a genuine hours-edit prior still resolves a follow-up,
  // unchanged.
  const genuineHoursPrior = "Open sundays from 10 in the morning to 10 pm";
  assert.equal(mightBeHoursEdit("yes i want to open it so assist me", genuineHoursPrior), true);
  assert.equal(parseHoursIntent("yes i want to open it so assist me", genuineHoursPrior, ALL_OPEN).kind, "proposal");
});

// ── 6. Note tool: isQuestionOrNonInstruction accepts note commands, and
//      extraction returns the owner's own words after the command, exactly,
//      unchanged and untranslated. Empty content is rejected. Real questions
//      are still rejected. ──────────────────────────────────────────────────

test("note-routing: isQuestionOrNonInstruction and extractOwnerWordsForNote accept every note command with content, verbatim", () => {
  const cases = [
    // [message, expectedExtractedClause]
    ["yes Save a note: Live test 1, we are closed on December 25.", "Live test 1, we are closed on December 25."],
    ["Save a note: Live test 1B, parking is behind the building.", "Live test 1B, parking is behind the building."],
    ["Save a note: we close at 3pm on Friday for staff training.", "we close at 3pm on Friday for staff training."],
    ["Add a note: delivery is free on Sundays.", "delivery is free on Sundays."],
    ["Enregistre une note : nous sommes fermés le 25 décembre.", "nous sommes fermés le 25 décembre."],
    ["Save our policy: no returns on custom orders.", "no returns on custom orders."],
    ["Note that we close every Sunday.", "we close every Sunday."],
    ["Remember that we close on Sundays", "we close on Sundays"],
    ["Note that the deposit is $200", "the deposit is $200"],
    ["Record that we require 48 hours notice", "we require 48 hours notice"],
    ["Store this rule: no pets", "no pets"],
    ["Add a note: we close at 5", "we close at 5"],
    ["Keep in mind that we do not deliver", "we do not deliver"],
    ["Please remember that we close at 5", "we close at 5"],
    ["Can you note that we close at 5", "we close at 5"],
    ["Can you please save our policy: no refunds", "no refunds"],
    ["Note que nous fermons tot le vendredi.", "nous fermons tot le vendredi."],
    ["Retiens que nous fermons le dimanche.", "nous fermons le dimanche."],
  ];

  for (const [message, expectedClause] of cases) {
    assert.equal(isNoteCommand(message), true, `precondition: isNoteCommand("${message}") must be true`);
    assert.equal(
      isQuestionOrNonInstruction(message),
      false,
      `isQuestionOrNonInstruction("${message}") must accept the note command`
    );
    assert.equal(
      extractOwnerWordsForNote(message),
      expectedClause,
      `extractOwnerWordsForNote("${message}") must return the owner's words verbatim`
    );
  }
});

test("note-routing: extractNoteCommandWords (the shared classifier's own extraction) matches the same clauses", () => {
  assert.equal(
    extractNoteCommandWords("Save a note: Live test 1B, parking is behind the building."),
    "Live test 1B, parking is behind the building."
  );
  assert.equal(
    extractNoteCommandWords("yes Save a note: Live test 1, we are closed on December 25."),
    "Live test 1, we are closed on December 25."
  );
  assert.equal(
    extractNoteCommandWords("Enregistre une note : nous sommes fermés le 25 décembre."),
    "nous sommes fermés le 25 décembre."
  );
});

test("note-routing: empty-content note commands are rejected (classifier true, extraction null)", () => {
  const emptyCases = ["Note that", "Remember our policy", "Save a note:", "Note que"];
  for (const message of emptyCases) {
    assert.equal(extractOwnerWordsForNote(message), null, `extractOwnerWordsForNote("${message}") must be null`);
  }
});

test("note-routing: real questions are still rejected by isQuestionOrNonInstruction, even with note-like words", () => {
  const questions = [
    "so no refund policy set up yet?",
    "what is our refund policy",
    "Remember that we close at 5?",
    "Please note that we are closed?",
    "Do you remember that we close Sundays?",
    "",
  ];
  for (const q of questions) {
    assert.equal(isQuestionOrNonInstruction(q), true, `isQuestionOrNonInstruction("${q}") must reject`);
  }
});

// ── 6b. "Remember:" (no space before the colon) must match, alongside
//        "remember :", "remember that", and "remember this:" ──────────────

test("note-routing: 'Remember:' matches with no space before the colon; 'remember :', 'remember that', 'remember this:' still match", () => {
  const cases = [
    ["Remember: we close on Sundays", "we close on Sundays"],
    ["REMEMBER: we close on Sundays", "we close on Sundays"],
    ["yes, remember: we close on Sundays", "we close on Sundays"],
    ["remember : we close on Sundays", "we close on Sundays"],
    ["remember that we close on Sundays", "we close on Sundays"],
    ["remember this: we close on Sundays", "we close on Sundays"],
  ];
  for (const [message, expectedClause] of cases) {
    assert.equal(isNoteCommand(message), true, `isNoteCommand("${message}") must be true`);
    assert.equal(mightBeHoursEdit(message, null), false, `mightBeHoursEdit("${message}", null) must be false`);
    assert.equal(parseHoursIntent(message, null, ALL_OPEN).kind, "none", `parseHoursIntent("${message}") must be "none"`);
    assert.equal(extractNoteCommandWords(message), expectedClause, `extractNoteCommandWords("${message}")`);
    assert.equal(extractOwnerWordsForNote(message), expectedClause, `extractOwnerWordsForNote("${message}")`);
  }
});

test("engine (f): 'Remember: we close on Sundays' reaches the provider; a proposeStoreHours call stores no hours proposal", async () => {
  resetState();
  let providerCalled = false;
  let toolCallCount = 0;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      toolCallCount++;
      if (toolCallCount === 1) {
        return {
          text: "",
          toolCalls: [{ id: "1", function: { name: "proposeStoreHours", arguments: "{}" } }],
        };
      }
      return { text: "I couldn't find a specific hours instruction.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("Remember: we close on Sundays", [], BASE_CTX);

  assert.equal(providerCalled, true, "'Remember: ...' must reach the provider, not the hours shortcut");
  const hoursInserts = dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals");
  assert.equal(hoursInserts.length, 0, "no hours proposal must be stored for 'Remember: ...'");
  assert.equal(result.proposal, null);
});

// ── 6c. "please note that ..." is NOT a note command (with or without a
//        leading yes/ok), but "can you please note that ..." and "could you
//        please note that ..." ARE. Routing for the non-command forms must
//        be identical to HEAD's (commit 59534486a, before any of this
//        work); routing for the two exception forms is new and intentional. ─

test("note-routing: 'please note that ...' is not a command (with/without a leading yes/ok); 'can you/could you please note that ...' are", () => {
  // Not note commands -- routing must match commit 59534486a (HEAD) exactly.
  // HEAD evidence (git show HEAD:lib/ai/organizer-hours-intent.ts +
  // organizer-knowledge-shared.ts, run standalone):
  //   "Please note that we close at 6pm on Sunday."
  //     mightBeHoursEdit = true, parseHoursIntent.kind = "ask"
  //     isQuestionOrNonInstruction = false, extractOwnerWordsForNote = "we close at 6pm on Sunday."
  //   "ok please note that we close on Sunday"
  //     mightBeHoursEdit = true, parseHoursIntent.kind = "proposal" ({sun:{closed:true}})
  //     isQuestionOrNonInstruction = true, extractOwnerWordsForNote = null
  assert.equal(isNoteCommand("Please note that we close at 6pm on Sunday."), false);
  assert.equal(mightBeHoursEdit("Please note that we close at 6pm on Sunday.", null), true, "must match HEAD");
  assert.equal(parseHoursIntent("Please note that we close at 6pm on Sunday.", null, ALL_OPEN).kind, "ask", "must match HEAD");
  assert.equal(isQuestionOrNonInstruction("Please note that we close at 6pm on Sunday."), false, "must match HEAD");
  assert.equal(
    extractOwnerWordsForNote("Please note that we close at 6pm on Sunday."),
    "we close at 6pm on Sunday.",
    "must match HEAD"
  );

  assert.equal(isNoteCommand("ok please note that we close on Sunday"), false);
  assert.equal(mightBeHoursEdit("ok please note that we close on Sunday", null), true, "must match HEAD");
  assert.deepEqual(
    parseHoursIntent("ok please note that we close on Sunday", null, ALL_OPEN),
    { kind: "proposal", changedHours: { sun: { closed: true } } },
    "must match HEAD"
  );
  assert.equal(isQuestionOrNonInstruction("ok please note that we close on Sunday"), true, "must match HEAD");
  assert.equal(extractOwnerWordsForNote("ok please note that we close on Sunday"), null, "must match HEAD");

  // Exception: ARE note commands, so routing now diverges from HEAD on
  // purpose -- this is the fix (no silent wrong hours proposal).
  for (const message of [
    "can you please note that we close on Sunday",
    "could you please note that we close on Sunday",
  ]) {
    assert.equal(isNoteCommand(message), true, `isNoteCommand("${message}") must be true (exception)`);
    assert.equal(mightBeHoursEdit(message, null), false, `mightBeHoursEdit("${message}", null) must be false`);
    assert.equal(parseHoursIntent(message, null, ALL_OPEN).kind, "none", `parseHoursIntent("${message}") must be "none"`);
    assert.equal(
      extractOwnerWordsForNote(message),
      "we close on Sunday",
      `extractOwnerWordsForNote("${message}")`
    );
  }

  // Unaffected regression locks, explicitly named in the spec.
  assert.equal(isNoteCommand("Please remember that we close at 5"), true);
  assert.equal(isNoteCommand("Can you note that we close at 5"), true);
});

// ── 6d. Empty content: no letter/digit, or only a single connector word
//        (that/this/it/them/to/our/the/a/please/que), or the old bare
//        noun-phrase form. An empty note command still stays out of the
//        hours shortcut. ────────────────────────────────────────────────────

test("note-routing: empty-content note commands are rejected by extraction, but stay out of the hours shortcut", () => {
  const emptyCases = [
    "Save a note.",
    "Note that.",
    "Save a note: .",
    "Add a note that",
    "Save a note: this",
    "Save a note please",
    "Keep in mind that",
    "Remember:",
    "Enregistre une note :",
  ];
  for (const message of emptyCases) {
    assert.equal(extractOwnerWordsForNote(message), null, `extractOwnerWordsForNote("${message}") must be null`);
    assert.equal(extractNoteCommandWords(message), null, `extractNoteCommandWords("${message}") must be null`);
    // Still a note command at the classifier level, and so still kept out of
    // the deterministic hours shortcut, even with nothing to save.
    assert.equal(isNoteCommand(message), true, `isNoteCommand("${message}") must stay true`);
    assert.equal(mightBeHoursEdit(message, null), false, `mightBeHoursEdit("${message}", null) must stay false`);
  }

  // Real short content, including a case with only digits/punctuation
  // besides letters, and accented text, must still work.
  assert.equal(extractOwnerWordsForNote("Store this rule: no pets"), "no pets");
  assert.equal(extractOwnerWordsForNote("Save a note: Closed 25/12"), "Closed 25/12");
  assert.equal(
    extractOwnerWordsForNote("Enregistre une note : fermés le 25 décembre."),
    "fermés le 25 décembre."
  );
});

// ── 6e. One positive case per English and French command form in the
//        original spec, with exact extracted words ─────────────────────────

test("note-routing: one positive case per command form, exact extracted words", () => {
  const cases = [
    // save|add|create (+ optional article) + note
    ["Save a note: no pets.", "no pets."],
    ["Add note: no pets.", "no pets."],
    ["Create a note: no pets.", "no pets."],
    // save|add|create|make|record|store|write + required article + note|rule|policy
    ["Make a rule: no shoes inside.", "no shoes inside."],
    ["Record a policy: no refunds after pickup.", "no refunds after pickup."],
    ["Store a note: back door stays locked.", "back door stays locked."],
    ["Write a rule: close by 9pm.", "close by 9pm."],
    // remember that / remember this: / remember:
    ["Remember that we close on Sundays.", "we close on Sundays."],
    ["Remember this: we close on Sundays.", "we close on Sundays."],
    ["Remember: we close on Sundays.", "we close on Sundays."],
    // note that / record that / keep in mind (that optional)
    ["Note that we close on Sundays.", "we close on Sundays."],
    ["Record that we close on Sundays.", "we close on Sundays."],
    ["Keep in mind that we close on Sundays.", "we close on Sundays."],
    ["Keep in mind we close on Sundays.", "we close on Sundays."],
    // French: enregistre|sauvegarde|ajoute|crée + une|la|cette|notre + note|règle|politique
    ["Enregistre une note : fermés le lundi.", "fermés le lundi."],
    ["Sauvegarde la règle : pas d'animaux.", "pas d'animaux."],
    ["Ajoute cette politique : pas de remboursement.", "pas de remboursement."],
    ["Crée notre note : fermeture le 25.", "fermeture le 25."],
    // French: note que / retiens que / souviens-toi que / souvenez-vous que
    ["Note que nous fermons le lundi.", "nous fermons le lundi."],
    ["Retiens que nous fermons le lundi.", "nous fermons le lundi."],
    ["Souviens-toi que nous fermons le lundi.", "nous fermons le lundi."],
    ["Souvenez-vous que nous fermons le lundi.", "nous fermons le lundi."],
  ];

  for (const [message, expectedClause] of cases) {
    assert.equal(isNoteCommand(message), true, `isNoteCommand("${message}") must be true`);
    assert.equal(extractOwnerWordsForNote(message), expectedClause, `extractOwnerWordsForNote("${message}")`);
  }
});

// ── 7. Engine-level, through runOrganizerAssistantTurn, with a fake provider
//      and a fake database (no network, no real model, no real DB) ─────────

const adminModule = require("@/lib/supabase-admin");

let mockKillSwitchQueue = null; // function(scope, n) -> rows, or null -> always []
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

const TENANT_ID = "33333333-3333-3333-3333-333333333333";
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

test("engine (a): both live-failure note messages reach the provider, never the deterministic hours shortcut", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "Noted.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  providerCalled = false;
  await runOrganizerAssistantTurn(
    "yes Save a note: Live test 1, we are closed on December 25.",
    [],
    BASE_CTX
  );
  assert.equal(providerCalled, true, "message 1 must reach the provider, not the hours shortcut");

  providerCalled = false;
  await runOrganizerAssistantTurn(
    "Save a note: Live test 1B, parking is behind the building.",
    [],
    BASE_CTX
  );
  assert.equal(providerCalled, true, "message 2 must reach the provider, not the hours shortcut");
});

test("engine (b): when the model calls proposeKnowledgeNote for a note command, exactly one note proposal is stored", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({
      text: "",
      toolCalls: [
        {
          id: "1",
          function: {
            name: "proposeKnowledgeNote",
            arguments: JSON.stringify({ title: "Parking", body: "placeholder, ignored by the tool" }),
          },
        },
      ],
    }),
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn(
    "Save a note: Live test 1B, parking is behind the building.",
    [],
    BASE_CTX
  );

  const noteInserts = dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals");
  assert.equal(noteInserts.length, 1, "exactly one note proposal must be stored");
  assert.equal(noteInserts[0].payload.action_type, "save_knowledge_note");
  assert.equal(noteInserts[0].payload.parameters.body, "Live test 1B, parking is behind the building.");
  assert.ok(result.proposal, "the proposal card must be returned");
  assert.equal(result.proposal.actionType, "save_knowledge_note");
});

test("engine (c): when the model calls proposeStoreHours for 'Remember that we close on Sundays', no hours proposal is stored", async () => {
  resetState();
  let toolCallCount = 0;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      toolCallCount++;
      if (toolCallCount === 1) {
        return {
          text: "",
          toolCalls: [{ id: "1", function: { name: "proposeStoreHours", arguments: "{}" } }],
        };
      }
      return { text: "I couldn't find a specific hours instruction.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("Remember that we close on Sundays", [], BASE_CTX);

  const hoursInserts = dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals");
  assert.equal(hoursInserts.length, 0, "no hours proposal must be stored for a note command");
  assert.equal(result.proposal, null);
});

test("engine (d): 'close on sundays' still stores an hours proposal deterministically, with no provider call", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const result = await runOrganizerAssistantTurn("close on sundays", [], BASE_CTX);

  assert.equal(providerCalled, false, "the deterministic hours shortcut must never call the model");
  assert.ok(result.proposal, "an hours proposal must still be drafted deterministically");
  const hoursInserts = dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals");
  assert.equal(hoursInserts.length, 1);
  assert.equal(hoursInserts[0].payload.action_type, "store_hours_update");
});

test("engine (e): a 'yes' follow-up after a note command stores no hours proposal, and does not take the deterministic shortcut", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "Understood.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const history = [{ role: "user", content: "Remember that we close on Sundays" }];
  const result = await runOrganizerAssistantTurn("yes", history, BASE_CTX);

  assert.equal(providerCalled, true, "'yes' after a note command must fall through to the model, not the hours shortcut");
  const hoursInserts = dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals");
  assert.equal(hoursInserts.length, 0, "no hours proposal must be stored");
  assert.equal(result.proposal, null);
});
