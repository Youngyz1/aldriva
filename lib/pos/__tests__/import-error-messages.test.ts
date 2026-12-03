import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

function extractCodes(text: string, patterns: RegExp[]): Set<string> {
  const out = new Set<string>();
  for (const re of patterns) {
    for (const m of text.matchAll(re)) if (m[1]) out.add(m[1]);
  }
  return out;
}

test("A3: parser refusal/issue codes and POS import route error codes have en and fr PosImportErrors messages", () => {
  const root = process.cwd();
  const csvImport = fs.readFileSync(path.join(root, "lib/pos/csv-import.ts"), "utf8");
  const csvCodes = extractCodes(csvImport, [
    /fileRefusal\(\s*["']([a-z0-9_]+)["']/g,
    /code:\s*["'](csv_[a-z0-9_]+)["']/g,
  ]);

  const routeDir = path.join(root, "app/api/pos/import");
  const routeCodes = new Set<string>();
  for (const entry of fs.readdirSync(routeDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const p = path.join(routeDir, entry.name, "route.ts");
    if (!fs.existsSync(p)) continue;
    const t = fs.readFileSync(p, "utf8");
    for (const c of extractCodes(t, [/jsonError\(\s*\d+\s*,\s*["']([a-z0-9_]+)["']/g])) routeCodes.add(c);
  }

  const en = JSON.parse(fs.readFileSync(path.join(root, "messages/en.json"), "utf8"));
  const fr = JSON.parse(fs.readFileSync(path.join(root, "messages/fr.json"), "utf8"));
  const enKeys = new Set(Object.keys(en.PosImportErrors ?? {}));
  const frKeys = new Set(Object.keys(fr.PosImportErrors ?? {}));

  const all = new Set([...csvCodes, ...routeCodes]);
  const missingEn = [...all].filter((c) => !enKeys.has(c)).sort();
  const missingFr = [...all].filter((c) => !frKeys.has(c)).sort();

  assert.deepEqual(missingEn, [], `Missing en PosImportErrors keys: ${missingEn.join(", ")}`);
  assert.deepEqual(missingFr, [], `Missing fr PosImportErrors keys: ${missingFr.join(", ")}`);
});

test("POS import commit warning/draft codes from migrations 290 and 295 have en and fr PosImportErrors messages", () => {
  const root = process.cwd();
  const migrationFiles = [
    "db/migration_290_pos_import_commit.sql",
    "db/migration_295_pos_import_commit_guard.sql",
  ];
  const codes = new Set<string>();
  for (const rel of migrationFiles) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    for (const c of extractCodes(text, [/array_append\(v_warnings,\s*'([a-z0-9_]+)'/g])) codes.add(c);
    // Draft-field warning rows are written with literal code 'draft_incomplete'.
    if (/severity,\s*field,\s*code,\s*message[\s\S]*?'warning',\s*f,\s*'draft_incomplete'/m.test(text)) {
      codes.add("draft_incomplete");
    }
  }

  const en = JSON.parse(fs.readFileSync(path.join(root, "messages/en.json"), "utf8"));
  const fr = JSON.parse(fs.readFileSync(path.join(root, "messages/fr.json"), "utf8"));
  const enKeys = new Set(Object.keys(en.PosImportErrors ?? {}));
  const frKeys = new Set(Object.keys(fr.PosImportErrors ?? {}));

  const missingEn = [...codes].filter((c) => !enKeys.has(c)).sort();
  const missingFr = [...codes].filter((c) => !frKeys.has(c)).sort();

  assert.deepEqual(missingEn, [], `Missing en PosImportErrors keys for migration warning/draft codes: ${missingEn.join(", ")}`);
  assert.deepEqual(missingFr, [], `Missing fr PosImportErrors keys for migration warning/draft codes: ${missingFr.join(", ")}`);
});
