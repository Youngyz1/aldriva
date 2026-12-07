/**
 * lib/pos/__tests__/pos-receipt-guards.test.ts
 *
 * Source-level guards for PR 5b: the one approved admin read for receipts must
 * stay narrow, and no other POS file may reach for the service-role client.
 * No DB, no render, no network.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "../../..");

function readText(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function walk(relDir: string): string[] {
  const out: string[] = [];
  const base = path.join(ROOT, relDir);
  if (!fs.existsSync(base)) return out;
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    const rel = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...walk(rel));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

// Built by concatenation so this guard file never trips its own scan.
const ADMIN_PKG = "supabase" + "-admin";
const ADMIN_FACTORY = "createSupabase" + "Admin";

const HELPER = "lib/pos/receipt-business-server.ts";

/**
 * Pinned allowlist. import-storage.ts and retention-run.ts predate PR 5b and
 * were already using the service-role client for storage/retention work; they
 * are out of scope here. Anything else under lib/pos or components/pos fails.
 */
const ADMIN_ALLOWED = new Set([
  "lib/pos/import-storage.ts",
  "lib/pos/retention-run.ts",
  HELPER,
]);

describe("POS receipt source guards", () => {
  test("the business-name helper makes exactly one narrow id,name select", () => {
    const source = readText(HELPER);
    const selects = source.match(/\.select\(/g) ?? [];
    assert.equal(selects.length, 1, `${HELPER} must contain exactly one .select(`);
    assert.ok(source.includes('select("id, name")'), `${HELPER} select must be exactly "id, name"`);
    assert.ok(!source.includes('select("*")'), `${HELPER} must not select *`);
  });

  test("the helper is documented as the approved exception", () => {
    assert.ok(readText(HELPER).includes("exception"), `${HELPER} must document the exception`);
  });

  test("no other file under lib/pos or components/pos uses the admin client", () => {
    const files = [...walk("lib/pos"), ...walk("components/pos")];
    assert.ok(files.length > 0, "expected POS source files to scan");
    for (const rel of files) {
      if (ADMIN_ALLOWED.has(rel)) continue;
      const source = readText(rel);
      assert.ok(!source.includes(ADMIN_PKG), `${rel} imports ${ADMIN_PKG}`);
      assert.ok(!source.includes(ADMIN_FACTORY), `${rel} calls ${ADMIN_FACTORY}`);
    }
  });

  test("the receipt action uses no select(*), no admin client, and gates with getPosAccess first", () => {
    const source = readText("lib/actions/pos-sales.ts");
    assert.ok(!source.includes('select("*")'), "pos-sales.ts must not select *");
    assert.ok(!source.includes(ADMIN_PKG), `pos-sales.ts must not import ${ADMIN_PKG}`);
    assert.ok(!source.includes(ADMIN_FACTORY), `pos-sales.ts must not call ${ADMIN_FACTORY}`);

    const gateAt = source.indexOf("getPosAccess(input.businessId)");
    const helperAt = source.indexOf("readBusinessNameForReceipt(input.businessId)");
    assert.ok(gateAt !== -1, "pos-sales.ts must call getPosAccess for the receipt action");
    assert.ok(helperAt !== -1, "pos-sales.ts must call readBusinessNameForReceipt");
    assert.ok(gateAt < helperAt, "getPosAccess must run before readBusinessNameForReceipt");

    const order = source.indexOf('pos_sale_items');
    assert.ok(order !== -1 && source.includes('.order("line_no"'), "items must be ordered by line_no");
  });
});
