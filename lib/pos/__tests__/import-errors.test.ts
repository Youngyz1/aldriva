import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { POS_IMPORT_HINTS, mapPosImportHint, mapPosImportError } from "../import-errors.ts";

function extractHintsFromSql(filePath: string): string[] {
  const sql = fs.readFileSync(filePath, "utf8");
  const hints = new Set<string>();
  for (const m of sql.matchAll(/HINT\s*=\s*'([^']+)'/g)) {
    const h = m[1];
    if (h.startsWith("pos_") || h === "barcode_sku_conflict") hints.add(h);
  }
  return [...hints];
}

test("maps every hint found in 289/290/295 SQL migrations", () => {
  const root = process.cwd();
  const files = [
    path.join(root, "db/migration_289_pos_import_staging.sql"),
    path.join(root, "db/migration_290_pos_import_commit.sql"),
    path.join(root, "db/migration_295_pos_import_commit_guard.sql"),
  ];
  const found = new Set<string>();
  for (const f of files) for (const h of extractHintsFromSql(f)) found.add(h);
  for (const hint of found) {
    assert.ok(POS_IMPORT_HINTS.includes(hint as any), `missing hint in POS_IMPORT_HINTS: ${hint}`);
    const mapped = mapPosImportHint(hint);
    assert.equal(mapped.code, hint);
    assert.equal(mapped.messageKey, hint);
  }
});

test("unknown hints map to generic code without leaking SQL text", () => {
  const mapped = mapPosImportError({ hint: "some_internal_sql_detail", message: "secret" });
  assert.equal(mapped.code, "pos_import_unknown");
  assert.equal(mapped.messageKey, "unknown");
});

test("maps known hint from error.hint", () => {
  const mapped = mapPosImportError({ hint: "pos_settings_missing", message: "ignored" });
  assert.deepEqual(mapped, { code: "pos_settings_missing", messageKey: "pos_settings_missing" });
});
