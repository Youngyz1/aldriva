/**
 * lib/__tests__/pos-dashboard-entry.test.cjs
 *
 * Source-level guard for the business-dashboard POS entry:
 * - messages/messages parity for the "Pos" namespace (en + fr),
 * - lib/staff/pos-access-server.ts asks the database for pos.view,
 * - the page and the layout both use that helper and never hardcode the key,
 * - the page is translation-driven and gates with notFound(),
 * - the layout adds the item without any POS capability list.
 * No DB, no render, no network.
 */

const assert = require("node:assert/strict");
const { test, describe } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
}
function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

const HELPER = "lib/staff/pos-access-server.ts";
const PAGE = "app/dashboard/businesses/[id]/pos/page.tsx";
const LAYOUT = "app/dashboard/businesses/[id]/layout.tsx";

describe("POS dashboard entry", () => {
  test('en and fr both define a "Pos" namespace with the same non-empty, dot-free keys', () => {
    const en = readJson("messages/en.json");
    const fr = readJson("messages/fr.json");

    assert.ok(en.Pos && typeof en.Pos === "object" && !Array.isArray(en.Pos), "en missing Pos namespace");
    assert.ok(fr.Pos && typeof fr.Pos === "object" && !Array.isArray(fr.Pos), "fr missing Pos namespace");

    const enKeys = Object.keys(en.Pos).sort();
    const frKeys = Object.keys(fr.Pos).sort();
    assert.deepEqual(frKeys, enKeys, "Pos keys differ between en and fr");
    assert.deepEqual(enKeys, ["intro", "title"], "Pos must define exactly title and intro");

    for (const key of enKeys) {
      assert.ok(!key.includes("."), `Pos key contains a dot: ${key}`);
      assert.equal(typeof en.Pos[key], "string", `en Pos.${key} is not a string`);
      assert.equal(typeof fr.Pos[key], "string", `fr Pos.${key} is not a string`);
      assert.ok(en.Pos[key].trim().length > 0, `en Pos.${key} is empty`);
      assert.ok(fr.Pos[key].trim().length > 0, `fr Pos.${key} is empty`);
    }

    const allIdentical = enKeys.every((key) => fr.Pos[key] === en.Pos[key]);
    assert.equal(allIdentical, false, "every fr Pos value is identical to en (untranslated)");
    assert.notEqual(en.Pos.title, fr.Pos.title, "Pos.title is not translated");
  });

  test("pos-access-server asks staff_has_permission for pos.view", () => {
    const source = readText(HELPER);
    assert.ok(source.includes("staff_has_permission"), "helper does not call staff_has_permission");
    assert.ok(/["']pos\.view["']/.test(source), "helper does not ask for pos.view");
    assert.ok(source.includes("export async function getPosAccess"), "helper does not export getPosAccess");
  });

  test("page and layout import getPosAccess, and neither hardcodes pos.view", () => {
    const importPattern = /import\s*\{\s*getPosAccess\s*\}\s*from\s*["']@\/lib\/staff\/pos-access-server["']/;
    for (const rel of [PAGE, LAYOUT]) {
      const source = readText(rel);
      assert.ok(importPattern.test(source), `${rel} does not import getPosAccess from the helper`);
      assert.ok(!source.includes("pos.view"), `${rel} must not contain the pos.view key`);
    }
  });

  test("the page gates with notFound() and reads the Pos namespace", () => {
    const source = readText(PAGE);
    assert.ok(/import\s*\{[^}]*\bnotFound\b[^}]*\}\s*from\s*["']next\/navigation["']/.test(source), "page does not import notFound");
    assert.ok(/if\s*\(\s*!access\.canView\s*\)\s*return\s+notFound\(\)/.test(source), "page does not notFound() when canView is false");
    const usesPosTranslations =
      /getTranslations\(\s*["']Pos["']\s*\)/.test(source) &&
      source.includes('t("title")') &&
      source.includes('t("intro")');
    const usesPlaceholder =
      /PosPlaceholder/.test(source) && /components\/pos\/PosPlaceholder/.test(source);
    assert.ok(usesPosTranslations || usesPlaceholder, "page does not render Pos translations or PosPlaceholder");
  });

  test("the layout adds POS without any POS capability list", () => {
    const source = readText(LAYOUT);
    assert.ok(/getPosAccess\(/.test(source), "layout does not call getPosAccess");
    assert.ok(source.includes("posAccess.canView"), "layout does not gate the item on canView");
    assert.ok(!/POS_(PERMISSIONS|CAPABILITIES)/.test(source), "layout references a POS permission constant");
    assert.ok(!/pos[^\n]*capabilit/i.test(source), "layout references a POS capability list");
  });
});
