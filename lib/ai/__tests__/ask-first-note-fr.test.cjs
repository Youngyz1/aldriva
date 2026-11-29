/**
 * lib/ai/__tests__/ask-first-note-fr.test.cjs
 *
 * Commit 15c: French owner statements get ask-first (single and list),
 * exactly as English ones do. English behavior stays byte-identical --
 * verified here by re-asserting the full set of fixtures from
 * ask-first-note.test.cjs/ask-first-note-fix.test.cjs that this commit's
 * regex changes could plausibly have touched, without editing those
 * files.
 *
 * Covers: French subjects/copulas/leading imperatives (isDeclarativeStatement),
 * French inquiry phrasing without "?" and the narrow inversion-question
 * veto (looksLikeQuestion), the widened strong/weak-word
 * detectOwnerMessageLocale (including the EST/LA/pour false-positive
 * guards), FR single and list ask-first detection end to end through the
 * engine, FR requests/questions vetoed, FR yes/no, and the English
 * regression lock.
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
  detectOwnerMessageLocale,
  detectAskFirstNoteCandidate,
  detectAskFirstCandidates,
  buildAskFirstText,
  buildAskFirstListText,
} = require("@/lib/ai/conversational-note.ts");
const { looksLikeQuestion } = require("@/lib/ai/organizer-knowledge-shared.ts");

// ── A. isDeclarativeStatement: French subjects/copulas/imperatives ─────────

test("isDeclarativeStatement: French subjects (nous/notre/nos/il y a/ici) and copulas (est/sont/était/étaient) are recognized", () => {
  const trueCases = [
    "nous fermons le dimanche",
    "notre wifi est gratuit",
    "nos prix incluent la TVA",
    "le parking est derrière le bâtiment",
    "la cuisine est fermée le lundi",
    "les clients sont bienvenus avec leurs animaux",
    "il y a un distributeur automatique dans le couloir",
    "ici le service est gratuit",
    "nous acceptons les cartes de crédit",
    "notre terrasse est ouverte toute l'année",
    "nous sommes fermés le 25 décembre",
    "notre dépôt est de 200 euros",
  ];
  for (const t of trueCases) {
    assert.equal(isDeclarativeStatement(t), true, `isDeclarativeStatement("${t}") must be true`);
  }
});

test("isDeclarativeStatement: 'on' is deliberately NOT a recognized French subject (English 'on' collision)", () => {
  // "fermons" alone (no nous/notre/copula) must stay false -- confirms we
  // did not accidentally widen the subject match to cover bare "on ferme...".
  assert.equal(isDeclarativeStatement("on ferme le dimanche"), false);
});

test("isDeclarativeStatement: French leading imperatives are vetoed, even with a later copula", () => {
  const vetoed = [
    "mets à jour le site web",
    "ajoute une nouvelle règle",
    "modifie les horaires d'ouverture",
    "ferme le magasin le dimanche",
    "ouvre le magasin à 9h",
    "Mets à jour le menu, il est périmé",
    "peux-tu mettre à jour les horaires",
    "pouvez-vous changer le menu",
    "veuillez mettre à jour le menu",
    "s'il vous plaît corrigez le prix",
  ];
  for (const t of vetoed) {
    assert.equal(isDeclarativeStatement(t), false, `isDeclarativeStatement("${t}") must be false`);
  }
});

test("isDeclarativeStatement: 'mets' (French imperative) does not veto the real English word 'met'", () => {
  assert.equal(isDeclarativeStatement("We met our sales goal this month."), true);
});

// ── B. looksLikeQuestion: French inquiry phrasing + inversion veto ─────────

test("looksLikeQuestion: French inquiry phrasing without '?' is recognized", () => {
  const questions = [
    "est-ce que nous sommes fermés dimanche",
    "qu'est-ce que vous proposez comme menu",
    "quel est le prix du menu",
    "quelle heure fermons-nous",
    "combien coûte la livraison",
    "pourquoi sommes-nous fermés",
    "comment changeons-nous le mot de passe wifi",
  ];
  for (const q of questions) {
    assert.equal(looksLikeQuestion(q), true, `looksLikeQuestion("${q}") must be true`);
  }
});

test("looksLikeQuestion: narrow French inversion-question veto (est|sont|a|ont|peut|peuvent|faut)-(il|elle|ils|elles|on)", () => {
  const inversionQuestions = [
    "le parking est-il gratuit",
    "sont-ils fermés le dimanche",
    "faut-il réserver",
    "peuvent-elles payer en ligne",
    "ont-ils une réservation",
    "peut-on payer en ligne",
  ];
  for (const q of inversionQuestions) {
    assert.equal(looksLikeQuestion(q), true, `looksLikeQuestion("${q}") must be true (inversion veto)`);
  }
});

test("detectAskFirstNoteCandidate: 'le parking est-il gratuit' is never offered as a candidate (inversion question)", () => {
  assert.equal(detectAskFirstNoteCandidate("le parking est-il gratuit"), null);
});

// ── C. detectOwnerMessageLocale: strong/weak word design ────────────────────

test("detectOwnerMessageLocale: English sentences with at most ONE weak word stay 'en'", () => {
  assert.equal(detectOwnerMessageLocale("the café is closed on Mondays"), "en");
  assert.equal(detectOwnerMessageLocale("our entrée special is jollof rice"), "en");
  assert.equal(detectOwnerMessageLocale("we serve crème brûlée on Fridays"), "en");
  assert.equal(detectOwnerMessageLocale("we pour fresh coffee every morning"), "en", "'pour' is a real English verb, never a French signal");
  assert.equal(detectOwnerMessageLocale("deliveries run 9am to 5pm EST"), "en", "one weak word ('est') alone is not enough");
  assert.equal(detectOwnerMessageLocale("we ship to LA"), "en", "one weak word ('la') alone is not enough");
});

test("detectOwnerMessageLocale: a strong word alone is still enough", () => {
  assert.equal(detectOwnerMessageLocale("Nous sommes fermés le dimanche"), "fr");
  assert.equal(detectOwnerMessageLocale("nous sommes fermes le dimanche"), "fr");
});

test("detectOwnerMessageLocale: two or more DISTINCT weak words is enough", () => {
  assert.equal(
    detectOwnerMessageLocale("Le parking est derrière le bâtiment"),
    "fr",
    "three distinct weak words: le, est, derrière"
  );
  assert.equal(detectOwnerMessageLocale("la cuisine est fermée"), "fr", "two distinct: la, est");
  assert.equal(detectOwnerMessageLocale("le menu est sur la table"), "fr", "le, est, sur, la -- well over two");
});

test("detectOwnerMessageLocale: repeating the SAME weak word twice does not count as two distinct", () => {
  assert.equal(
    detectOwnerMessageLocale("le menu and le wifi"),
    "en",
    "'le' appears twice but is only one distinct weak word"
  );
});

// ── D. FR single / list ask-first detection, end to end ─────────────────────

test("detectAskFirstCandidates: a genuine French single statement produces a 'single' candidate", () => {
  const r = detectAskFirstCandidates("nous fermons le dimanche");
  assert.deepEqual(r, { kind: "single", candidate: "nous fermons le dimanche" });
});

test("detectAskFirstCandidates: a two-statement French message produces a 'list' candidate", () => {
  const r = detectAskFirstCandidates("Le parking est derrière le bâtiment. Le wifi est gratuit.");
  assert.deepEqual(r, {
    kind: "list",
    candidates: ["Le parking est derrière le bâtiment.", "Le wifi est gratuit."],
  });
});

test("detectAskFirstCandidates: a French request segment mixed with a fact falls through to the model (whole message)", () => {
  const r = detectAskFirstCandidates("Le parking est derrière le bâtiment. Peux-tu mettre à jour le menu.");
  assert.deepEqual(r, { kind: "none" });
});

test("detectAskFirstNoteCandidate: French requests are vetoed", () => {
  const vetoed = [
    "peux-tu mettre à jour les horaires",
    "pouvez-vous changer le menu",
    "je veux changer la description",
    "j'ai besoin d'ajouter une règle",
    "merci de supprimer cette section",
    "veuillez mettre à jour le menu",
    "s'il vous plaît corrigez le prix",
    "mets à jour le site web",
    "ajoute une nouvelle règle",
    "modifie les horaires d'ouverture",
  ];
  for (const t of vetoed) {
    assert.equal(detectAskFirstNoteCandidate(t), null, `detectAskFirstNoteCandidate("${t}") must be vetoed`);
  }
});

test("detectAskFirstNoteCandidate: French questions are vetoed", () => {
  const vetoed = [
    "est-ce que nous sommes fermés dimanche",
    "qu'est-ce que vous proposez comme menu",
    "quel est le prix du menu",
    "quelle heure fermons-nous",
    "combien coûte la livraison",
    "pourquoi sommes-nous fermés",
    "comment changeons-nous le mot de passe wifi",
    "le parking est-il gratuit",
  ];
  for (const t of vetoed) {
    assert.equal(detectAskFirstNoteCandidate(t), null, `detectAskFirstNoteCandidate("${t}") must be vetoed`);
  }
});

test("detectAskFirstNoteCandidate: French note commands are excluded (isNoteCommand takes precedence)", () => {
  assert.equal(detectAskFirstNoteCandidate("enregistre une note : nous fermons le dimanche"), null);
  assert.equal(detectAskFirstNoteCandidate("retiens que le wifi est gratuit"), null);
  assert.equal(detectAskFirstNoteCandidate("note que le parking est gratuit"), null);
});

// ── E. Engine-level: FR single/list detection, yes/no ───────────────────────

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

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;

const TENANT_ID = "77777777-7777-7777-7777-777777777777";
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

test("engine: a French single statement is diverted to the FR ask-first reply, zero provider calls", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const result = await runOrganizerAssistantTurn("nous fermons le dimanche", [], BASE_CTX);

  assert.equal(providerCalled, false);
  assert.equal(result.proposal, null);
  assert.equal(noteInserts().length, 0);
  assert.equal(result.refusalReason, "note_ask_first");
  assert.equal(result.text, buildAskFirstText("nous fermons le dimanche", "fr"));
});

test("engine: a French two-statement message is diverted to the FR ask-first LIST reply", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const msg = "Le parking est derrière le bâtiment. Le wifi est gratuit.";
  const result = await runOrganizerAssistantTurn(msg, [], BASE_CTX);

  assert.equal(providerCalled, false);
  assert.equal(result.proposal, null);
  assert.equal(noteInserts().length, 0);
  assert.equal(result.refusalReason, "note_ask_first_list");
  assert.equal(
    result.text,
    buildAskFirstListText(["Le parking est derrière le bâtiment.", "Le wifi est gratuit."], "fr")
  );
});

test("engine: 'oui' confirms a French single ask-first context and creates the proposal", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    {
      role: "assistant",
      content: buildAskFirstText("nous fermons le dimanche", "fr"),
      metadata: { kind: "note_ask_first" },
    },
  ];
  const result = await runOrganizerAssistantTurn("oui", history, BASE_CTX);

  assert.equal(noteInserts().length, 1);
  assert.ok(result.proposal);
  assert.equal(result.proposal.parameters.body, "nous fermons le dimanche");
});

test("engine: 'non' declines a French single ask-first context, zero inserts", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => { providerCalled = true; return { text: "unused", toolCalls: [] }; },
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    {
      role: "assistant",
      content: buildAskFirstText("nous fermons le dimanche", "fr"),
      metadata: { kind: "note_ask_first" },
    },
  ];
  const result = await runOrganizerAssistantTurn("non", history, BASE_CTX);

  assert.equal(providerCalled, false);
  assert.equal(result.text, "D'accord, je ne l'enregistrerai pas.");
  assert.equal(result.proposal, null);
  assert.equal(noteInserts().length, 0);
});

test("engine: 'oui' confirms a French LIST ask-first context and creates both proposals", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const candidates = ["Le parking est derrière le bâtiment.", "Le wifi est gratuit."];
  const history = [
    {
      role: "assistant",
      content: buildAskFirstListText(candidates, "fr"),
      metadata: { kind: "note_ask_first_list" },
    },
  ];
  const result = await runOrganizerAssistantTurn("oui", history, BASE_CTX);

  assert.equal(noteInserts().length, 2);
  assert.ok(result.proposal);
  assert.equal(result.proposal.parameters.body, candidates[0]);
  assert.equal(result.additionalProposals.length, 1);
  assert.equal(result.additionalProposals[0].parameters.body, candidates[1]);
});

test("engine: 'non' declines a French LIST ask-first context, zero inserts", async () => {
  resetState();
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const candidates = ["Le parking est derrière le bâtiment.", "Le wifi est gratuit."];
  const history = [
    {
      role: "assistant",
      content: buildAskFirstListText(candidates, "fr"),
      metadata: { kind: "note_ask_first_list" },
    },
  ];
  const result = await runOrganizerAssistantTurn("non", history, BASE_CTX);

  assert.equal(result.text, "D'accord, je ne l'enregistrerai pas.");
  assert.equal(result.proposal, null);
  assert.equal(noteInserts().length, 0);
});

// ── F. Hours gate interaction: report-only, unchanged behavior ─────────────

test("characterization: 'nous fermons le dimanche' is NOT diverted by the hours gate (it does not recognize French at all) -- single ask-first fires instead", async () => {
  resetState();
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return { toolCall: async () => ({ text: "", toolCalls: [] }), generateText: async () => ({ text: "" }) };
  };

  const result = await runOrganizerAssistantTurn("nous fermons le dimanche", [], BASE_CTX);

  assert.equal(providerCalled, false);
  const hoursInserts = dbCalls.filter((c) => c.action === "insert" && c.table === "organizer_ai_proposals" && c.payload.action_type === "store_hours_update");
  assert.equal(hoursInserts.length, 0, "the hours tool must never fire for French text -- it does not recognize French verbs");
  assert.equal(result.refusalReason, "note_ask_first");
});

// ── G. English regression lock (re-asserted here, no existing file edited) ─

test("English regression lock: isDeclarativeStatement true/false cases are unchanged", () => {
  const trueCases = [
    "we close on Sundays",
    "we're closed on holidays",
    "our policy is no refunds",
    "the business is closed on Mondays",
    "it's closed on Mondays",
    "parking is behind the building",
    "the deposit was $200 last month",
    "we make our bread fresh daily",
    "our deposit is set at $200",
    "we add a service charge",
  ];
  for (const t of trueCases) assert.equal(isDeclarativeStatement(t), true, t);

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
    "prices change on Fridays",
  ];
  for (const t of falseCases) assert.equal(isDeclarativeStatement(t), false, t);
});

test("English regression lock: detectOwnerMessageLocale English/French cases are unchanged", () => {
  assert.equal(detectOwnerMessageLocale("we close on Sundays"), "en");
  assert.equal(detectOwnerMessageLocale("parking is behind the building"), "en");
  assert.equal(detectOwnerMessageLocale(""), "en");
  assert.equal(detectOwnerMessageLocale("   "), "en");
  assert.equal(detectOwnerMessageLocale("Nous sommes fermés le dimanche"), "fr");
  assert.equal(detectOwnerMessageLocale("nous sommes fermes le dimanche"), "fr");
});

test("English regression lock: request-marker veto and single-candidate ask-first fixtures are unchanged", () => {
  assert.equal(detectAskFirstNoteCandidate("we close on Sundays"), "we close on Sundays");
  assert.equal(detectAskFirstNoteCandidate("parking is behind the building"), "parking is behind the building");
  assert.equal(detectAskFirstNoteCandidate("the menu is outdated, please update it"), null);
  assert.equal(detectAskFirstNoteCandidate("please update the menu"), null);
  assert.equal(detectAskFirstNoteCandidate("can you fix the website"), null);
});

// ── H. Fix: a French copula alone (est/sont/était/étaient) is never
//      enough on its own -- it must be corroborated by
//      detectOwnerMessageLocale independently agreeing the message is
//      French. Without this, a bare "EST"/"LA"-style token coincidentally
//      matching a French copula/weak-word falsely flipped an ordinary
//      English sentence to declarative. ─────────────────────────────────

test("isDeclarativeStatement: a bare French-copula-shaped token with no other French signal does NOT make an English sentence declarative", () => {
  assert.equal(
    isDeclarativeStatement("send me the report by 5pm EST"),
    false,
    "'EST' alone is not a French signal -- detectOwnerMessageLocale stays 'en'"
  );
  assert.equal(
    isDeclarativeStatement("give me the sales as of 5pm EST"),
    false,
    "same -- one weak word ('est') is not enough for detectOwnerMessageLocale to call it French"
  );
});

test("detectAskFirstNoteCandidate: the same two EST sentences are never offered as ask-first candidates", () => {
  assert.equal(detectAskFirstNoteCandidate("send me the report by 5pm EST"), null);
  assert.equal(detectAskFirstNoteCandidate("give me the sales as of 5pm EST"), null);
});

test("isDeclarativeStatement: 'deliveries to LA are late' -- actual result reported, not asserted false -- is true via the genuine English copula 'are', unrelated to the French-copula gate", () => {
  // "LA" happens to also match the French weak word "la", but this
  // sentence's declarative-ness comes entirely from the UNCHANGED English
  // EN_COPULA_RE match on "are" -- the French-copula gate (this fix) never
  // enters into it at all. Documented here, not silently assumed.
  assert.equal(isDeclarativeStatement("deliveries to LA are late"), true);
  assert.equal(detectOwnerMessageLocale("deliveries to LA are late"), "en", "one weak word ('la') alone is not French");
  assert.equal(
    detectAskFirstNoteCandidate("deliveries to LA are late"),
    "deliveries to LA are late",
    "a genuine English declarative statement -- offered as a candidate, same as any other"
  );
});

test("isDeclarativeStatement: all 12 French true cases from section A still hold with the copula gate in place", () => {
  const trueCases = [
    "nous fermons le dimanche",
    "notre wifi est gratuit",
    "nos prix incluent la TVA",
    "le parking est derrière le bâtiment",
    "la cuisine est fermée le lundi",
    "les clients sont bienvenus avec leurs animaux",
    "il y a un distributeur automatique dans le couloir",
    "ici le service est gratuit",
    "nous acceptons les cartes de crédit",
    "notre terrasse est ouverte toute l'année",
    "nous sommes fermés le 25 décembre",
    "notre dépôt est de 200 euros",
  ];
  for (const t of trueCases) {
    assert.equal(isDeclarativeStatement(t), true, `isDeclarativeStatement("${t}") must still be true`);
  }
});
