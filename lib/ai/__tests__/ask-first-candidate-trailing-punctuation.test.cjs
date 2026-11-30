/**
 * lib/ai/__tests__/ask-first-candidate-trailing-punctuation.test.cjs
 *
 * Gap 35: detectAskFirstCandidates (lib/ai/conversational-note.ts) strips
 * trailing comma/semicolon/colon and whitespace from each candidate's end
 * (single and list), at detection time -- but leaves a terminal . ! ?
 * exactly as today. Every other detection check (question/note-command/
 * declarative/request-marker/quote/hours) still runs against the
 * ORIGINAL, unstripped segment -- only the final returned candidate
 * string changes.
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

const { detectAskFirstCandidates } = require("@/lib/ai/conversational-note.ts");

// ── Single candidate ─────────────────────────────────────────────────────

test("detectAskFirstCandidates (single): a trailing comma is stripped", () => {
  const r = detectAskFirstCandidates("we close early today,");
  assert.deepEqual(r, { kind: "single", candidate: "we close early today" });
});

test("detectAskFirstCandidates (single): a trailing semicolon is stripped", () => {
  const r = detectAskFirstCandidates("our deposit is $200;");
  assert.deepEqual(r, { kind: "single", candidate: "our deposit is $200" });
});

test("detectAskFirstCandidates (single): a trailing colon is stripped", () => {
  const r = detectAskFirstCandidates("the policy is simple:");
  assert.deepEqual(r, { kind: "single", candidate: "the policy is simple" });
});

test("detectAskFirstCandidates (single): mixed trailing whitespace and soft punctuation, in any order, is fully stripped", () => {
  const r1 = detectAskFirstCandidates("we close early today,   ");
  assert.deepEqual(r1, { kind: "single", candidate: "we close early today" });

  // No semicolon here deliberately -- a semicolon is an unconditional
  // multi-candidate split point (splitIntoNoteSegments), so one trailing
  // among other soft punctuation would turn this into a 2-segment message
  // instead of exercising the single-candidate stripping path.
  const r2 = detectAskFirstCandidates("we close early today : , ");
  assert.deepEqual(r2, { kind: "single", candidate: "we close early today" });
});

test("detectAskFirstCandidates (single): a terminal period/exclamation/question-adjacent punctuation is left exactly as today", () => {
  // Note: a literal trailing "?" would already be rejected earlier by
  // looksLikeQuestion -- this asserts "." and "!" survive untouched.
  const r1 = detectAskFirstCandidates("we close early today.");
  assert.deepEqual(r1, { kind: "single", candidate: "we close early today." });

  const r2 = detectAskFirstCandidates("parking is behind the building!");
  assert.deepEqual(r2, { kind: "single", candidate: "parking is behind the building!" });
});

test("detectAskFirstCandidates (single): a candidate with no trailing soft punctuation is byte-identical to before (regression lock)", () => {
  const r1 = detectAskFirstCandidates("we close on Sundays");
  assert.deepEqual(r1, { kind: "single", candidate: "we close on Sundays" });

  const r2 = detectAskFirstCandidates("parking is behind the building");
  assert.deepEqual(r2, { kind: "single", candidate: "parking is behind the building" });
});

test("detectAskFirstCandidates (single, French): trailing soft punctuation is stripped the same way for a French candidate", () => {
  const r = detectAskFirstCandidates("nous fermons le dimanche,");
  assert.deepEqual(r, { kind: "single", candidate: "nous fermons le dimanche" });
});

// ── List candidates ──────────────────────────────────────────────────────

test("detectAskFirstCandidates (list): trailing soft punctuation is stripped independently on each candidate", () => {
  const r = detectAskFirstCandidates("Parking is behind the building, ; Our deposit is $200:");
  assert.deepEqual(r, {
    kind: "list",
    candidates: ["Parking is behind the building", "Our deposit is $200"],
  });
});

test("detectAskFirstCandidates (list): a terminal period on a segment is left exactly as today", () => {
  const r = detectAskFirstCandidates("Our wifi is free. Parking is behind the building,");
  assert.deepEqual(r, {
    kind: "list",
    candidates: ["Our wifi is free.", "Parking is behind the building"],
  });
});

test("detectAskFirstCandidates (list): a list with no trailing soft punctuation on any segment is byte-identical to before (regression lock)", () => {
  const r = detectAskFirstCandidates(
    "parking is behind the building; our wifi password is on the receipt"
  );
  assert.deepEqual(r, {
    kind: "list",
    candidates: ["parking is behind the building", "our wifi password is on the receipt"],
  });
});

test("detectAskFirstCandidates (list, French): trailing soft punctuation is stripped on French segments too", () => {
  const r = detectAskFirstCandidates("Le parking est derrière le bâtiment. Le wifi est gratuit,");
  assert.deepEqual(r, {
    kind: "list",
    candidates: ["Le parking est derrière le bâtiment.", "Le wifi est gratuit"],
  });
});

// ── Stripping must never change any OTHER detection outcome ─────────────

test("detectAskFirstCandidates: trailing soft punctuation does not change question/request/quote/hours detection outcomes", () => {
  // A question with a trailing comma inside it is still a question (the
  // check runs on the original text; a dangling comma can't turn a
  // question into a statement).
  assert.deepEqual(detectAskFirstCandidates("what are our hours,"), { kind: "none" });
  // A request with a trailing colon is still a request.
  assert.deepEqual(detectAskFirstCandidates("please update our hours page:"), { kind: "none" });
  // A quote-containing candidate with a trailing semicolon is still excluded.
  assert.deepEqual(detectAskFirstCandidates('the sign says "no dogs";'), { kind: "none" });
});
