/**
 * lib/ai/__tests__/knowledge-tab-18c.test.cjs
 *
 * Commit 18c: Knowledge tab redesign & AI settings page:
 * - Note search filter (pure function)
 * - Count text formatting (EN/FR)
 * - Catalog EN/FR key parity
 * - Viewer cannot see mutation controls
 * - Empty state, copy fix, and settings page auth/back link
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../..");

require.extensions[".ts"] = function compileTs(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const {
  KT,
  filterKnowledgeNotes,
  formatNotesCount,
  resolveKtLocale,
} = require(path.join(ROOT, "lib/ai/knowledge-tab-strings.ts"));

const knowledgeTabSource = fs.readFileSync(
  path.join(ROOT, "components/dashboard/ai/KnowledgeTab.tsx"),
  "utf8"
);

const settingsPageSource = fs.readFileSync(
  path.join(ROOT, "app/dashboard/org/[id]/ai/settings/page.tsx"),
  "utf8"
);

test("18c: filterKnowledgeNotes filters by title and body case-insensitively", () => {
  const notes = [
    { id: "1", title: "Cancellation Policy", body: "Free cancellation up to 48 hours." },
    { id: "2", title: "Parking", body: "Behind the main building on Elm Street." },
    { id: "3", title: "Deposits", body: "Refundable $200 security deposit at pickup." },
  ];

  assert.equal(filterKnowledgeNotes(notes, "").length, 3);
  assert.equal(filterKnowledgeNotes(notes, "   ").length, 3);

  const byTitle = filterKnowledgeNotes(notes, "parking");
  assert.deepEqual(
    byTitle.map((n) => n.id),
    ["2"]
  );

  const byBody = filterKnowledgeNotes(notes, "REFUNDABLE");
  assert.deepEqual(
    byBody.map((n) => n.id),
    ["3"]
  );

  const byTrimmed = filterKnowledgeNotes(notes, "  48 hours  ");
  assert.deepEqual(
    byTrimmed.map((n) => n.id),
    ["1"]
  );

  assert.deepEqual(filterKnowledgeNotes(notes, "nonexistent-xyz"), []);
});

test("18c: formatNotesCount renders N of 100 notes in EN and FR", () => {
  assert.equal(formatNotesCount(0, "en"), "0 of 100 notes");
  assert.equal(formatNotesCount(12, "en"), "12 of 100 notes");
  assert.equal(formatNotesCount(5, "fr"), "5 sur 100 notes");
  assert.equal(resolveKtLocale("fr-FR"), "fr");
  assert.equal(resolveKtLocale("en-US"), "en");
  assert.equal(resolveKtLocale(undefined), "en");
});

test("18c: KT EN and FR catalogs have identical non-empty keys and updated description", () => {
  const enKeys = Object.keys(KT.en).sort();
  const frKeys = Object.keys(KT.fr).sort();
  assert.deepEqual(enKeys, frKeys);

  for (const key of enKeys) {
    assert.equal(typeof KT.en[key], "string", `KT.en.${key} must be a string`);
    assert.equal(typeof KT.fr[key], "string", `KT.fr.${key} must be a string`);
    assert.ok(KT.en[key].trim().length > 0, `KT.en.${key} must be non-empty`);
    assert.ok(KT.fr[key].trim().length > 0, `KT.fr.${key} must be non-empty`);
  }

  assert.equal(
    KT.en.sectionDesc,
    "Short notes about your policies. The assistant reads them when it answers."
  );
  assert.ok(!knowledgeTabSource.includes("top 5 most relevant notes"));
});

test("18c: viewer cannot see add, edit, delete, or profile save controls", () => {
  // Add Note button in header
  assert.match(knowledgeTabSource, /\{canEdit && \(\s*<Button[\s\S]*?\{t\.addNote\}/);
  // Add first note button in empty state
  assert.match(knowledgeTabSource, /\{canEdit && \(\s*<div>\s*<Button[\s\S]*?\{t\.addFirstNote\}/);
  // Starter template chips in empty state
  assert.match(knowledgeTabSource, /\{canEdit && \(\s*<div className="space-y-2\.5">[\s\S]*?STARTER_TEMPLATES\.map/);
  // Note row action menu (Edit / Delete)
  assert.match(knowledgeTabSource, /\{canEdit && \(\s*<DropdownMenu>/);
  // Profile save button
  assert.match(knowledgeTabSource, /\{canEdit && \(\s*<Button type="submit" disabled=\{savingProfile\}/);
});

test("18c: empty state shows invitation, starter chips, and add-first-note action", () => {
  assert.match(knowledgeTabSource, /notes\.length === 0 \?/);
  assert.match(knowledgeTabSource, /\{t\.emptyTitle\}/);
  assert.match(knowledgeTabSource, /\{t\.emptyDesc\}/);
  assert.match(knowledgeTabSource, /\{t\.starterLabel\}/);
  assert.match(knowledgeTabSource, /\{t\.addFirstNote\}/);
});

test("18c: settings page enforces auth, tenant, role checks and links back to AI page", () => {
  assert.match(settingsPageSource, /getCurrentUser\(\)/);
  assert.match(settingsPageSource, /requireTenantContext\(user\.id,\s*organizerId,\s*ENTITY_ROLES_ALL\)/);
  assert.match(settingsPageSource, /getEntityRole\(user\.id,\s*organizerId\)/);
  assert.match(settingsPageSource, /getLocale\(\)/);
  assert.match(settingsPageSource, /href=\{`\/dashboard\/org\/\$\{organizerId\}\/ai`\}/);
});
