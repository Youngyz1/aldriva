/**
 * lib/ai/__tests__/hours-gate-price-veto.test.cjs
 *
 * Commit 16c (Bug 1): "change the price of Jellof Smoky rice to 45" and
 * "change the price of Pasta to 45" were both answered by the
 * deterministic store-hours gate with "I didn't catch a specific
 * opening-hours instruction..." -- EDIT_VERB_RE matched the bare word
 * "change" with zero other hours-shaped evidence, so mightBeHoursEdit
 * diverted the whole message into the hours flow before it ever reached
 * the model.
 *
 * Fix: mightBeHoursEdit/isDirectHoursEditPhrase now also require hours
 * vocabulary (an "hour(s)" word, "open"/"opening", "close"/"closing", a
 * day name, or an explicit clock time) alongside the edit/close verb, and
 * are vetoed outright when the message names a non-hours topic (price,
 * menu, item(s), sold out, promo, discount) -- EXCEPT when it also
 * carries an "hour(s)" word or an explicit time (e.g. "update the menu
 * hours to 9am to 5pm" really is an hours edit). parseHoursIntent /
 * parseCompleteInstruction / looksLikeQuestion are untouched.
 *
 * Covers:
 *   A. The six required examples (must stay hours, must not be hours).
 *   B. Every existing regression-lock fixture from Gate 1's own
 *      verification, re-asserted directly.
 *   C. Engine-level: the bug-report message reaches the provider/price
 *      tool, never the hours fallback text.
 *   D. Commit 16c decision 3: the 402/429 "busy" message now uses
 *      detectOwnerMessageLocale(userPrompt) -- the owner's CURRENT
 *      message language -- instead of resolveAiLocale(ctx.userId) (the
 *      stored profile/cookie locale). Same class of bug 15a-fix already
 *      fixed for the ask-first template.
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

const { mightBeHoursEdit, parseHoursIntent } = require("@/lib/ai/organizer-hours-intent.ts");

// ── A. The six required examples ────────────────────────────────────────

test("must stay hours: hours-vocabulary messages still trigger mightBeHoursEdit", () => {
  const mustStayHours = [
    "set Monday hours 9am to 5pm",
    "close Sundays at 6pm",
    "we close at 6pm on Sundays",
    "update the menu hours to 9am to 5pm",
  ];
  for (const message of mustStayHours) {
    assert.equal(mightBeHoursEdit(message, null), true, `"${message}" must still trigger the hours gate`);
  }
});

test("must NOT be hours: price/menu messages with no hours vocabulary no longer trigger mightBeHoursEdit", () => {
  const mustNotBeHours = [
    "change the price of Pasta to 45",
    "change the price on Friday to 45",
    "open the menu items page",
    "change the price of Jellof Smoky rice to 45",
  ];
  for (const message of mustNotBeHours) {
    assert.equal(mightBeHoursEdit(message, null), false, `"${message}" must NOT trigger the hours gate`);
  }
});

test("'update the menu hours to 9am to 5pm' still resolves a real hours proposal (parseHoursIntent untouched)", () => {
  const ALL_OPEN = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const result = parseHoursIntent("update the menu hours to 9am to 5pm", null, ALL_OPEN);
  assert.equal(result.kind, "proposal");
});

// ── B. Existing regression locks, re-verified directly ──────────────────

test("regression lock: 'close on sundays' stays true", () => {
  assert.equal(mightBeHoursEdit("close on sundays", null), true);
});

test("regression lock: the bare-follow-up branch is untouched", () => {
  assert.equal(
    mightBeHoursEdit("yes i want to open it so assist me", "Open sundays from 10 in the morning to 10 pm"),
    true
  );
  assert.equal(mightBeHoursEdit("yes that's right", "how much revenue did we make this month"), false);
  assert.equal(mightBeHoursEdit("what are our hours", null), false);
  assert.equal(mightBeHoursEdit("cancel the last change", null), false);
});

test("regression lock: note commands are still never hijacked into the hours shortcut", () => {
  const noteFixtures = [
    "Save our policy: no returns on custom orders.",
    "Note that we close every Sunday.",
    "Remember that we close on Sundays",
    "Remember: we close on Sundays",
  ];
  for (const message of noteFixtures) {
    assert.equal(mightBeHoursEdit(message, null), false, `"${message}" must stay false`);
  }
});

test("regression lock: 'Please note that we close at 6pm on Sunday.' and 'ok please note that we close on Sunday' must match HEAD (true)", () => {
  assert.equal(mightBeHoursEdit("Please note that we close at 6pm on Sunday.", null), true);
  assert.equal(mightBeHoursEdit("ok please note that we close on Sunday", null), true);
});

// ── C. Engine-level ──────────────────────────────────────────────────────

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
const localeModule = require("@/lib/ai/locale");

const originalLoadOrganizerCapabilities = organizerToolsModule.loadOrganizerCapabilities;
const originalGetTenantAIProvider = tenantProviderModule.getTenantAIProvider;
const originalResolveAiLocale = localeModule.resolveAiLocale;

const TENANT_ID = "13131313-1313-1313-1313-131313131313";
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
  localeModule.resolveAiLocale = originalResolveAiLocale;
});

test("engine: 'change the price of Jellof Smoky rice to 45' reaches the provider, never the hours fallback text", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return {
        text: "",
        toolCalls: [{ id: "1", function: { name: "proposePriceChange", arguments: JSON.stringify({ itemType: "menu_item", itemId: "x", newPrice: 45 }) } }],
      };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("change the price of Jellof Smoky rice to 45", [], BASE_CTX);

  assert.equal(providerCalled, true, "must reach the provider, not the hours shortcut");
  assert.notEqual(
    result.text,
    'I didn\'t catch a specific opening-hours instruction in that message — tell me the day and time, e.g. "close Sundays at 6pm".'
  );
});

test("engine: 'change the price of Pasta to 45' reaches the provider, never the hours fallback text", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  let providerCalled = false;
  tenantProviderModule.getTenantAIProvider = async () => ({
    toolCall: async () => {
      providerCalled = true;
      return { text: "I'll update that price.", toolCalls: [] };
    },
    generateText: async () => ({ text: "unused" }),
  });

  const result = await runOrganizerAssistantTurn("change the price of Pasta to 45", [], BASE_CTX);

  assert.equal(providerCalled, true, "must reach the provider, not the hours shortcut");
  assert.notEqual(
    result.text,
    'I didn\'t catch a specific opening-hours instruction in that message — tell me the day and time, e.g. "close Sundays at 6pm".'
  );
});

// ── D. Decision 3: the 402/429 busy message uses the owner's CURRENT
//      message language, not the stored profile/cookie locale ──────────

function providerThrowing402() {
  return async () => ({
    toolCall: async () => {
      throw new Error("OpenRouter API responded with status 402: insufficient credits");
    },
    generateText: async () => ({ text: "unused" }),
  });
}

test("busy message: an English message with a French PROFILE locale still gets the English busy message", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  // The profile/cookie locale is "fr" -- if the fix regressed to reading
  // this instead of the message's own language, the assertion below
  // would see the French text and fail.
  localeModule.resolveAiLocale = async () => "fr";
  tenantProviderModule.getTenantAIProvider = providerThrowing402();

  const result = await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(result.providerErrorCode, "http_402");
  assert.equal(result.text, "The assistant is busy right now. Please try again in a minute.");
});

test("busy message: a French message with an English PROFILE locale still gets the French busy message", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  localeModule.resolveAiLocale = async () => "en";
  tenantProviderModule.getTenantAIProvider = providerThrowing402();

  const result = await runOrganizerAssistantTurn("Quel est notre revenu ce mois-ci?", [], BASE_CTX);

  assert.equal(result.providerErrorCode, "http_402");
  assert.equal(result.text, "L'assistant est occupé pour le moment. Veuillez réessayer dans une minute.");
});

test("busy message: resolveAiLocale is never called for the 402/429 path (message-locale only, no DB lookup)", async () => {
  organizerToolsModule.loadOrganizerCapabilities = async () => BASE_CAPS;
  let resolveAiLocaleCalled = false;
  localeModule.resolveAiLocale = async () => {
    resolveAiLocaleCalled = true;
    return "fr";
  };
  tenantProviderModule.getTenantAIProvider = providerThrowing402();

  await runOrganizerAssistantTurn("What's our revenue this month?", [], BASE_CTX);

  assert.equal(resolveAiLocaleCalled, false, "the 402/429 busy message must not consult the profile/cookie locale at all");
});
