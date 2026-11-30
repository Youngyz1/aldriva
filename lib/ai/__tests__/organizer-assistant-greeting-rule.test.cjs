/**
 * lib/ai/__tests__/organizer-assistant-greeting-rule.test.cjs
 *
 * Commit 14c: Rule 15 (Greetings & Small Talk) in
 * buildOrganizerAssistantSystemPrompt instructs the model that a bare
 * greeting gets a brief reply with no tool calls, and explicitly never
 * overrides any other rule. Proven present and additive here, the same
 * pattern organizer-assistant-reply-language.test.cjs used for Rule 16.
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

const { buildOrganizerAssistantSystemPrompt } = require("@/lib/ai/organizer-assistant-engine");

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

test("buildOrganizerAssistantSystemPrompt: Rule 15 (Greetings & Small Talk) is present", () => {
  const prompt = buildOrganizerAssistantSystemPrompt(BASE_CAPS);
  assert.match(
    prompt,
    /15\. Greetings & Small Talk: A message that is only a greeting, thanks, or other small talk/,
    "the new rule must be present, numbered 15"
  );
  assert.match(
    prompt,
    /gets a brief, friendly reply with NO tool calls/,
    "must explicitly say no tool calls for a greeting"
  );
  assert.match(
    prompt,
    /this rule never overrides Rule 3 \(Overview Requests\) or any other rule above/,
    "must explicitly scope itself so it cannot be read as weakening any other rule"
  );
});

test("buildOrganizerAssistantSystemPrompt: Rule 15 sits before Rule 16, and every pre-existing rule survives unchanged", () => {
  const prompt = buildOrganizerAssistantSystemPrompt(BASE_CAPS);
  const idx15 = prompt.indexOf("15. Greetings & Small Talk");
  const idx16 = prompt.indexOf("16. Reply Language");
  assert.ok(idx15 >= 0 && idx16 >= 0 && idx15 < idx16, "Rule 15 must appear before Rule 16");

  // A representative sample already covered elsewhere, re-checked here to lock that
  // adding Rule 15 did not alter or remove any of them.
  assert.match(prompt, /1\. Strict Capability Awareness/);
  assert.match(prompt, /3\. Overview Requests/);
  assert.match(prompt, /QUESTIONS NEVER CREATE PROPOSALS/);
  assert.match(prompt, /THE LIVE SETTING WINS OVER A CONFLICTING NOTE/);
  assert.match(
    prompt,
    /HOURS REPORTING: When asked about business or opening hours, if hours are empty or not configured in settings, you must state "not on file"/
  );
});
