/**
 * lib/ai/registry/__tests__/save-knowledge-note-single-source.test.cjs
 *
 * Commit 4: the note-content rules (length, secrets, email, phone, card) used
 * to exist twice — once in validateKnowledgeNoteContent
 * (lib/ai/organizer-knowledge-shared.ts, the live propose-time call) and once
 * duplicated inline in SAVE_KNOWLEDGE_NOTE_ACTION.fields.{title,body}.validate
 * (registry, exercised only by tests). They now live once, in
 * validateNoteTitle/validateNoteBody (organizer-knowledge-shared.ts);
 * validateKnowledgeNoteContent is a thin wrapper over them, and the registry
 * action's fields call them directly.
 *
 * This file covers three things commit 4 is specifically answerable for:
 *  1. For a table of inputs, validateKnowledgeNoteContent and the registry's
 *     field validators agree on valid/invalid AND on the exact error message
 *     (not just pass/fail — agreement on which rule fired).
 *  2. Source-level single-source check: save-knowledge-note.ts no longer
 *     imports SECRET_RE/EMAIL_RE/PHONE_RE/CARD_RE (no local copy of the
 *     patterns), and proposeKnowledgeNote (organizer-tools.ts) now goes
 *     through SAVE_KNOWLEDGE_NOTE_ACTION.fields, not validateKnowledgeNoteContent.
 *  3. Stored values: a field validator's return value is the trimmed string,
 *     matching what proposeKnowledgeNote now stores in `parameters`.
 *
 * Does NOT re-test proposeKnowledgeNote's owner-words extraction,
 * question-detection, role gate, or propose/confirm flow — those are
 * unchanged and covered by lib/ai/__tests__/organizer-ai-round1.test.cjs and
 * lib/ai/registry/__tests__/save-knowledge-note-action.test.cjs.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../../..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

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

const { validateKnowledgeNoteContent } = require("@/lib/ai/organizer-knowledge-shared");
const { SAVE_KNOWLEDGE_NOTE_ACTION } = require("@/lib/ai/registry/actions/save-knowledge-note");

const SAVE_KNOWLEDGE_NOTE_PATH = path.join(ROOT, "lib", "ai", "registry", "actions", "save-knowledge-note.ts");
const ORGANIZER_TOOLS_PATH = path.join(ROOT, "lib", "ai", "organizer-tools.ts");

const VALID_TITLE = "Cancellation Policy";
const VALID_BODY = "Free cancellation up to 48 hours before pickup.";

// Each case replaces exactly one field with the test value and keeps the
// other at a known-valid default, so there is never more than one fault per
// call — the only scenario in which the old (combined) and new (per-field)
// implementations are both well-defined to produce the identical message.
const CASES = [
  { label: "empty title", field: "title", value: "" },
  { label: "empty body", field: "body", value: "" },
  { label: "whitespace-only title", field: "title", value: "   " },
  { label: "whitespace-only body", field: "body", value: "   " },
  { label: "title at 100 chars (boundary, valid)", field: "title", value: "T".repeat(100) },
  { label: "title at 101 chars (over limit)", field: "title", value: "T".repeat(101) },
  { label: "body at 1500 chars (boundary, valid)", field: "body", value: "Z".repeat(1500) },
  { label: "body at 1501 chars (over limit)", field: "body", value: "Z".repeat(1501) },
  { label: "secret in title", field: "title", value: "Our key is sk_live_abc123 for Stripe." },
  { label: "secret in body", field: "body", value: "Our key is sk_live_abc123 for Stripe." },
  { label: "email in title", field: "title", value: "Email owner@example.com for details." },
  { label: "email in body", field: "body", value: "Email owner@example.com for details." },
  { label: "phone in title", field: "title", value: "Call +2348012345678 for help." },
  { label: "phone in body", field: "body", value: "Call +2348012345678 for help." },
  { label: "16-digit card number in title", field: "title", value: "Card number 4111111111111111 was charged." },
  { label: "16-digit card number in body", field: "body", value: "Card number 4111111111111111 was charged." },
  { label: "fully valid note", field: "none", value: null },
];

function buildPair(testCase) {
  if (testCase.field === "title") return { title: testCase.value, body: VALID_BODY };
  if (testCase.field === "body") return { title: VALID_TITLE, body: testCase.value };
  return { title: VALID_TITLE, body: VALID_BODY };
}

/** Mirrors validateKnowledgeNoteContent's own order (title fully, then body) so a single-fault case always agrees. */
function validateViaRegistryFields(title, body) {
  try {
    const validatedTitle = SAVE_KNOWLEDGE_NOTE_ACTION.fields.title.validate(title);
    const validatedBody = SAVE_KNOWLEDGE_NOTE_ACTION.fields.body.validate(body);
    return { valid: true, title: validatedTitle, body: validatedBody };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : String(err) };
  }
}

test("knowledge-note rules: validateKnowledgeNoteContent and registry field validators agree on valid/invalid and exact error message", () => {
  for (const testCase of CASES) {
    const { title, body } = buildPair(testCase);

    const wrapperResult = validateKnowledgeNoteContent(title, body);
    const fieldResult = validateViaRegistryFields(title, body);

    assert.equal(
      fieldResult.valid,
      wrapperResult.valid,
      `${testCase.label}: valid/invalid classification must match (wrapper=${wrapperResult.valid}, fields=${fieldResult.valid})`
    );

    if (!wrapperResult.valid) {
      assert.equal(
        fieldResult.error,
        wrapperResult.error,
        `${testCase.label}: error message must match exactly (wrapper="${wrapperResult.error}", fields="${fieldResult.error}")`
      );
    }
  }
});

test("knowledge-note rules: registry field validators return the trimmed string on success", () => {
  const result = validateViaRegistryFields("  Holiday Closing  ", "  We are closed on December 25.  ");
  assert.equal(result.valid, true);
  assert.equal(result.title, "Holiday Closing");
  assert.equal(result.body, "We are closed on December 25.");
});

test("single source: save-knowledge-note.ts does not import the content-rule regexes", () => {
  const source = fs.readFileSync(SAVE_KNOWLEDGE_NOTE_PATH, "utf8");
  for (const name of ["SECRET_RE", "EMAIL_RE", "PHONE_RE", "CARD_RE"]) {
    assert.ok(
      !source.includes(name),
      `save-knowledge-note.ts must not import or reference ${name} — the rules live once in organizer-knowledge-shared.ts`
    );
  }
  assert.ok(
    source.includes("validateNoteTitle") && source.includes("validateNoteBody"),
    "save-knowledge-note.ts must delegate to validateNoteTitle/validateNoteBody"
  );
});

test("single source: proposeKnowledgeNote uses the registry fields, not validateKnowledgeNoteContent", () => {
  const source = fs.readFileSync(ORGANIZER_TOOLS_PATH, "utf8");
  assert.ok(
    !source.includes("validateKnowledgeNoteContent"),
    "organizer-tools.ts must no longer reference validateKnowledgeNoteContent (import or call)"
  );
  assert.ok(
    source.includes("SAVE_KNOWLEDGE_NOTE_ACTION.fields.title.validate") &&
      source.includes("SAVE_KNOWLEDGE_NOTE_ACTION.fields.body.validate"),
    "proposeKnowledgeNote must validate rawTitle/rawBody through SAVE_KNOWLEDGE_NOTE_ACTION.fields"
  );
});
