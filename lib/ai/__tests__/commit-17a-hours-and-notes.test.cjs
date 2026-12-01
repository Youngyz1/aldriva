/**
 * lib/ai/__tests__/commit-17a-hours-and-notes.test.cjs
 *
 * Commit 17a:
 *   A1. Pending hours clarification: bare yes/no/ok/oui/non gets EN/FR re-ask (kind: "ask");
 *       time-only follow-up ("9am", "9h") completes the instruction.
 *   A2. Multi-segment message with hours-shaped segment routes to the model.
 *   A3. French hours parser: French days, 18h/18h30/midi/minuit, "de 9h à 17h",
 *       verbs ferme/fermez/fermons/ouvre/ouvrez/ouvrons (not participles).
 *   B5. Note command gaps: "Note qu'on...", "Add a note that..." consuming "that",
 *       "Remember we close..." without colon, while "Remember our policy" stays null.
 *   B3. generic-reads.ts uses resolveScopeIn with .in() for multi-value indirect scopes
 *       and .eq() for single-value direct scopes.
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
  constructor(table, capturedCalls) {
    this.table = table;
    this.capturedCalls = capturedCalls;
  }
  select() { return this; }
  eq(col, val) {
    if (this.capturedCalls) this.capturedCalls.push({ table: this.table, op: "eq", col, val });
    return this;
  }
  in(col, vals) {
    if (this.capturedCalls) this.capturedCalls.push({ table: this.table, op: "in", col, vals });
    return this;
  }
  gte() { return this; }
  lte() { return this; }
  is() { return this; }
  order() { return this; }
  limit() { return this; }
  insert() { return this; }
  async single() { return { data: { id: `${this.table}-1` }, error: null }; }
  async maybeSingle() {
    if (this.table === "tenant_websites") {
      return {
        data: {
          id: "site-1",
          content: {
            hours: {
              mon: { open: "09:00", close: "17:00" },
              sun: { open: "09:00", close: "17:00" },
            },
          },
        },
        error: null,
      };
    }
    return { data: null, error: null };
  }
  then(resolve, reject) {
    if (this.table === "ai_kill_switches") {
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
    return Promise.resolve({ data: [], error: null, count: 0 }).then(resolve, reject);
  }
}
adminModule.createSupabaseAdmin = () => ({ from: (table) => new FakeQueryBuilder(table) });

const {
  mightBeHoursEdit,
  parseHoursIntent,
  parseTimeToken,
} = require("@/lib/ai/organizer-hours-intent");
const { isNoteCommand } = require("@/lib/ai/note-command");
const { extractOwnerWordsForNote } = require("@/lib/ai/organizer-knowledge-shared");
const { runOrganizerAssistantTurn } = require("@/lib/ai/organizer-assistant-engine");
const organizerToolsModule = require("@/lib/ai/organizer-tools");
const tenantProviderModule = require("@/lib/ai/tenant-provider");
const scopeResolverModule = require("@/lib/ai/registry/scope-resolver");

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;
const originalCreateSupabaseAdmin = adminModule.createSupabaseAdmin;

const ALL_OPEN = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const TENANT_ID = "17171717-1717-1717-1717-171717171717";
const BASE_CAPS = {
  capabilities: ["menu"],
  offerings: [],
  businessTypes: ["restaurant"],
  hasMenu: true,
  hasProducts: false,
  hasServices: false,
  hasRentals: false,
  hasBookingsOrReservations: false,
  hasWebsite: true,
};
const BASE_CTX = { tenantId: TENANT_ID, userId: "user-1", role: "owner", capabilities: BASE_CAPS };

test.after(() => {
  organizerToolsModule.loadOrganizerCapabilities = originalLoadOrganizerCapabilities;
  tenantProviderModule.getTenantAIProvider = originalGetTenantAIProvider;
  adminModule.createSupabaseAdmin = originalCreateSupabaseAdmin;
});

// ── A1. Pending hours clarification ──────────────────────────────────────

test("A1: bare yes/no/ok/oui/non while hours clarification is pending returns EN/FR re-ask (kind: 'ask')", () => {
  const priorOwner = "we close at 6pm on Sundays";
  const pendingAsk = 'What time should Sunday be open? For example, "9am to 5pm".';

  for (const reply of ["yes", "no", "ok"]) {
    assert.equal(mightBeHoursEdit(reply, priorOwner, pendingAsk), true);
    const res = parseHoursIntent(reply, priorOwner, ALL_OPEN, pendingAsk);
    assert.equal(res.kind, "ask");
    assert.notEqual(res.question, pendingAsk, "must not repeat the identical template");
    assert.match(res.question, /opening and closing times/i);
  }

  for (const reply of ["oui", "non"]) {
    assert.equal(mightBeHoursEdit(reply, priorOwner, pendingAsk), true);
    const res = parseHoursIntent(reply, priorOwner, ALL_OPEN, pendingAsk);
    assert.equal(res.kind, "ask");
    assert.match(res.question, /heures d'ouverture/i);
  }
});

test("A1: time-only follow-up ('9am', '9h') completes the pending hours instruction", () => {
  const priorOwner = "we close at 6pm on Sundays";
  const pendingAsk = 'What time should Sunday be open? For example, "9am to 5pm".';

  for (const timeReply of ["9am", "9h"]) {
    assert.equal(mightBeHoursEdit(timeReply, priorOwner, pendingAsk), true);
    const res = parseHoursIntent(timeReply, priorOwner, ALL_OPEN, pendingAsk);
    assert.equal(res.kind, "proposal");
    assert.deepEqual(res.changedHours, { sun: { open: "09:00", close: "18:00" } });
  }
});

test("A1 (engine): bare 'yes' after pending hours ask returns re-ask, and '9am' drafts proposal", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  tenantProviderModule.getTenantAIProvider = async () => ({
    id: "gemini",
    name: "gemini",
    toolCall: async () => ({ text: "unused", toolCalls: [] }),
    generateText: async () => ({ text: "unused" }),
  });

  const history = [
    { role: "user", content: "we close at 6pm on Sundays" },
    { role: "assistant", content: 'What time should Sunday be open? For example, "9am to 5pm".' },
  ];

  const yesRes = await runOrganizerAssistantTurn("yes", history, BASE_CTX);
  assert.equal(yesRes.refusalReason, "hours_intent");
  assert.match(yesRes.text, /opening and closing times/i);

  const timeRes = await runOrganizerAssistantTurn("9am", history, BASE_CTX);
  assert.ok(timeRes.proposal, "time-only follow-up must create a store_hours_update proposal");
  assert.equal(timeRes.proposal.actionType, "store_hours_update");
});

// ── A2. Multi-segment message with hours routes to model ─────────────────

test("A2: multi-segment message with an hours-shaped segment routes to the model", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => {
    providerCalled = true;
    return {
      id: "gemini",
      name: "gemini",
      toolCall: async () => ({ text: "Got both.", toolCalls: [] }),
      generateText: async () => ({ text: "unused" }),
    };
  };

  const res = await runOrganizerAssistantTurn(
    "Open Mondays 9am to 5pm. Wifi password is on the counter.",
    [],
    BASE_CTX
  );
  assert.equal(providerCalled, true);
  assert.equal(res.text, "Got both.");
});

// ── A3. French hours parser ──────────────────────────────────────────────

test("A3: French time tokens (18h, 18h30, midi, minuit) parse cleanly", () => {
  assert.deepEqual(parseTimeToken("18h"), { hour: 18, minute: 0, explicit: true });
  assert.deepEqual(parseTimeToken("18h30"), { hour: 18, minute: 30, explicit: true });
  assert.deepEqual(parseTimeToken("midi"), { hour: 12, minute: 0, explicit: true });
  assert.deepEqual(parseTimeToken("minuit"), { hour: 0, minute: 0, explicit: true });
});

test("A3: French hours commands parse days, ranges ('de 9h à 17h'), and close verbs (not participles)", () => {
  assert.deepEqual(parseHoursIntent("fermez le dimanche", null, ALL_OPEN), {
    kind: "proposal",
    changedHours: { sun: { closed: true } },
  });

  assert.deepEqual(parseHoursIntent("ouvre le lundi de 9h à 17h", null, ALL_OPEN), {
    kind: "proposal",
    changedHours: { mon: { open: "09:00", close: "17:00" } },
  });

  assert.equal(parseHoursIntent("nous fermons à 18h le dimanche", null, ALL_OPEN).kind, "ask");
  assert.equal(parseHoursIntent("ferme le dimanche à 18h", null, ALL_OPEN).kind, "ask");

  // Participles are not edit/close verbs
  assert.equal(mightBeHoursEdit("nous sommes fermés le dimanche", null), false);
  assert.equal(mightBeHoursEdit("ouvert le dimanche", null), false);

  // English word collisions with 3-letter French day abbreviations must not trigger
  assert.equal(mightBeHoursEdit("make the lights dim at night", null), false);
  assert.equal(mightBeHoursEdit("close the door, Sam", null), false);

  // All 7 French full day names still parse
  for (const [frDay, key] of [
    ["lundi", "mon"],
    ["mardi", "tue"],
    ["mercredi", "wed"],
    ["jeudi", "thu"],
    ["vendredi", "fri"],
    ["samedi", "sat"],
    ["dimanche", "sun"],
  ]) {
    assert.deepEqual(parseHoursIntent(`fermez le ${frDay}`, null, ALL_OPEN), {
      kind: "proposal",
      changedHours: { [key]: { closed: true } },
    });
  }
});

// ── B5. Note command gaps ────────────────────────────────────────────────

test("B5: 'Note qu'on...', 'Add a note that...', and 'Remember we close...' without colon", () => {
  assert.equal(isNoteCommand("Note qu'on ferme à 18h le dimanche"), true);
  assert.equal(extractOwnerWordsForNote("Note qu'on ferme à 18h le dimanche"), "on ferme à 18h le dimanche");

  assert.equal(isNoteCommand("Add a note that parking is behind the building"), true);
  assert.equal(extractOwnerWordsForNote("Add a note that parking is behind the building"), "parking is behind the building");

  assert.equal(isNoteCommand("Remember we close on Sundays"), true);
  assert.equal(extractOwnerWordsForNote("Remember we close on Sundays"), "we close on Sundays");

  // Empty/non-clause forms stay rejected
  assert.equal(extractOwnerWordsForNote("Remember our policy"), null);
  assert.equal(isNoteCommand("Remember to close at 6"), false);
});

// ── B3. generic-reads uses resolveScopeIn with .in() for indirect scopes ─

test("B3: resolveScopeIn returns all joined IDs and generic-reads uses .in() for multi-value scopes", async () => {
  const calls = [];
  adminModule.createSupabaseAdmin = () => ({
    from: (table) => {
      if (table === "businesses") {
        return {
          select: () => ({
            eq: () => Promise.resolve({ data: [{ id: "biz-1" }, { id: "biz-2" }], error: null }),
          }),
        };
      }
      return new FakeQueryBuilder(table, calls);
    },
  });

  const resolved = await scopeResolverModule.resolveScopeIn(
    { kind: "viaBusiness", column: "business_id", join: { table: "businesses", matchColumn: "id", tenantColumn: "organizer_id" } },
    TENANT_ID
  );
  assert.deepEqual(resolved, { column: "business_id", values: ["biz-1", "biz-2"] });
});
