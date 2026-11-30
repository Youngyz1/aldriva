/**
 * lib/ai/registry/__tests__/save-knowledge-note-action.test.cjs
 *
 * Registry-mechanics coverage for the save_knowledge_note ActionDefinition
 * port (commit 3). Does NOT re-test proposeKnowledgeNote's own owner-words
 * extraction, question-detection, or propose/confirm flow — those are
 * unchanged and still covered by lib/ai/__tests__/organizer-ai-round1.test.cjs.
 * This file covers only what the registry port adds: minimumRole matches
 * ENTITY_ROLES_MANAGE, and the field validators reproduce
 * validateKnowledgeNoteContent's pass/fail behavior.
 */
"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../../..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

const originalResolveFilename = Module._resolveFilename;
require.extensions[".ts"] = function compileTs(module, filename) {
  const source = require("node:fs").readFileSync(filename, "utf8");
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

test("save_knowledge_note action: minimumRole matches ENTITY_ROLES_MANAGE exactly", () => {
  const { SAVE_KNOWLEDGE_NOTE_ACTION } = require("@/lib/ai/registry/actions/save-knowledge-note");
  const { ENTITY_ROLES_MANAGE } = require("@/lib/entity-auth");
  assert.deepEqual([...SAVE_KNOWLEDGE_NOTE_ACTION.minimumRole], [...ENTITY_ROLES_MANAGE]);
});

test("save_knowledge_note action: field allowlist is exactly title and body", () => {
  const { SAVE_KNOWLEDGE_NOTE_ACTION } = require("@/lib/ai/registry/actions/save-knowledge-note");
  assert.deepEqual(Object.keys(SAVE_KNOWLEDGE_NOTE_ACTION.fields).sort(), ["body", "title"]);
});

test("save_knowledge_note action: has no checkStale (knowledge notes have no stale-state check today)", () => {
  const { SAVE_KNOWLEDGE_NOTE_ACTION } = require("@/lib/ai/registry/actions/save-knowledge-note");
  assert.equal(SAVE_KNOWLEDGE_NOTE_ACTION.checkStale, undefined);
});

test("save_knowledge_note action: title/body validators accept the same valid content validateKnowledgeNoteContent accepts", () => {
  const { SAVE_KNOWLEDGE_NOTE_ACTION } = require("@/lib/ai/registry/actions/save-knowledge-note");
  const { validateKnowledgeNoteContent } = require("@/lib/ai/organizer-knowledge-shared");

  const title = "Holiday Closing";
  const body = "We are closed on December 25.";
  assert.equal(validateKnowledgeNoteContent(title, body).valid, true);

  assert.equal(SAVE_KNOWLEDGE_NOTE_ACTION.fields.title.validate(title), title);
  assert.equal(SAVE_KNOWLEDGE_NOTE_ACTION.fields.body.validate(body), body);
});

test("save_knowledge_note action: title/body validators reject the same bad content validateKnowledgeNoteContent rejects", () => {
  const { SAVE_KNOWLEDGE_NOTE_ACTION } = require("@/lib/ai/registry/actions/save-knowledge-note");
  const { validateKnowledgeNoteContent } = require("@/lib/ai/organizer-knowledge-shared");

  const cases = [
    { title: "", body: "Some body text." },
    { title: "Title", body: "" },
    { title: "Title", body: "x".repeat(1501) },
    { title: "x".repeat(101), body: "Some body text." },
    { title: "Title", body: "Contact us at owner@example.com for details." },
    { title: "Title", body: "Call us at 555-123-4567." },
    { title: "Title", body: "Card number 4111 1111 1111 1111." },
    { title: "Title", body: "Our API key is sk_live_abcdefghijklmnopqrstuvwx." },
  ];

  for (const { title, body } of cases) {
    const originalResult = validateKnowledgeNoteContent(title, body);
    assert.equal(originalResult.valid, false, `expected validateKnowledgeNoteContent to reject: ${JSON.stringify({ title, body })}`);

    let fieldRejected = false;
    try {
      SAVE_KNOWLEDGE_NOTE_ACTION.fields.title.validate(title);
      SAVE_KNOWLEDGE_NOTE_ACTION.fields.body.validate(body);
    } catch {
      fieldRejected = true;
    }
    assert.ok(fieldRejected, `expected field validators to also reject: ${JSON.stringify({ title, body })}`);
  }
});
