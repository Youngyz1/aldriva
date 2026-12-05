import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { mock } from "node:test";
import { POS_ERROR_HINTS, POS_EXTRA_ERROR_KEYS, logPosError, mapPosError, parsePosStockShortDetail } from "../errors.ts";

type HintRow = { hint: string; migration: string; file: string; line: number; text: string };

function extractHintRowsFromForwardSqlFiles(migrations: string[]): HintRow[] {
  const root = process.cwd();
  const rows: HintRow[] = [];
  for (const n of migrations) {
    const matches = fs.readdirSync(path.join(root, "db"))
      .filter((f) => f.startsWith(`migration_${n}_`) && f.endsWith(".sql"))
      .filter((f) => !f.endsWith("_rollback.sql") && !f.endsWith("_verification.sql") && !f.endsWith("_verify.sql"));
    assert.equal(matches.length, 1, `expected one forward migration for ${n}, got ${matches.join(", ")}`);
    const file = path.join(root, "db", matches[0]);
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/HINT\s*=\s*'(pos_[^']+)'/g)) {
        rows.push({ hint: m[1], migration: n, file: matches[0], line: i + 1, text: line.trim() });
      }
    });
  }
  return rows;
}


test("POS_ERROR_HINTS has exactly 34 unique entries", () => {
  assert.equal(POS_ERROR_HINTS.length, 34);
  assert.equal(new Set(POS_ERROR_HINTS).size, 34);
});

test("every POS_ERROR_HINTS entry maps to code=messageKey=hint", () => {
  for (const hint of POS_ERROR_HINTS) {
    const mapped = mapPosError({ hint });
    assert.deepEqual(mapped, { code: hint, messageKey: hint }, hint);
  }
});

test("SQL forward 300-306 hints are reported and required RPC hints are covered", () => {
  const rows = extractHintRowsFromForwardSqlFiles(["300", "301", "302", "303", "304", "305", "306"]);
  const fromSql = [...new Set(rows.map((r) => r.hint))].sort();
  const known = new Set<string>(POS_ERROR_HINTS);
  const missingRows = rows.filter((r) => !known.has(r.hint));
  const missingInCode = [...new Set(missingRows.map((r) => r.hint))].sort();
  const extraInCode = [...POS_ERROR_HINTS].filter((h) => !fromSql.includes(h)).sort();

  console.log("POS_HINTS_FROM_SQL_300_306=" + JSON.stringify(fromSql));
  console.log("POS_HINTS_IN_CODE=" + JSON.stringify([...POS_ERROR_HINTS].sort()));
  console.log("MISSING_IN_CODE=" + JSON.stringify(missingInCode));
  console.log("MISSING_ROWS=" + JSON.stringify(missingRows));
  console.log("EXTRA_IN_CODE=" + JSON.stringify(extraInCode));

  // The 4 register-guard hints must be mapped (they surface via pos_create_register / register writes).
  for (const required of [
    "pos_register_branch_mismatch",
    "pos_register_business_immutable",
    "pos_register_location_archived",
    "pos_register_location_invalid",
  ]) {
    assert.equal(known.has(required), true, `missing required mapped hint: ${required}`);
  }

  // Known trigger-only hints not mapped yet (reported, not silently mapped).
  // pos_currency_locked: migration_301_pos_sales.sql:243 trigger pos_settings_currency_lock(); surfaces on pos_settings currency UPDATE (e.g. savePosSettings table update) when sales/shifts exist.
  // pos_shift_immutable: migration_300_pos_registers_shifts.sql:151,156 trigger pos_shift_guard(); surfaces on direct pos_shifts DELETE/UPDATE of closed shifts (not raised by 302 open/close happy path).
  // pos_shift_identity_immutable: migration_300_pos_registers_shifts.sql:162 trigger pos_shift_guard(); surfaces on direct pos_shifts identity-column UPDATE.
  // pos_sale_immutable: migration_301_pos_sales.sql:159,172,191,204,218,223,228 triggers pos_sales/_items/_payments guards; surfaces on direct DELETE/UPDATE of financial rows (future void/refund RPCs may interact; 303 inserts only).
  // pos_sale_status_transition: migration_301_pos_sales.sql:177 trigger pos_sales_guard(); surfaces on direct pos_sales status UPDATE or future refund/void RPCs.
  const knownUnmappedTriggerHints = [
    "pos_currency_locked",
    "pos_sale_immutable",
    "pos_sale_status_transition",
    "pos_shift_identity_immutable",
    "pos_shift_immutable",
  ];
  // Hints raised outside migrations 300-306 that are intentionally mapped in POS_ERROR_HINTS.
  // permission_escalation_denied: db/migration_241_escalation_guard.sql:103,110,117 trigger staff_guard_permission_escalation(); surfaces when a caller grants a role permission they do not hold (e.g. pos_ensure_cashier_role inserts into staff_role_permissions).
  const knownOutside300To306Hints = [
    "permission_escalation_denied",
  ];
  assert.deepEqual(missingInCode, knownUnmappedTriggerHints, "unexpected unmapped hints in 300-306");
  assert.deepEqual(extraInCode, knownOutside300To306Hints, "unexpected hints in POS_ERROR_HINTS not found in 300-306 forward SQL");
});

test("unknown/missing hint maps to pos_unknown without leaking SQL text", () => {
  const cases = [
    { hint: "some_other_thing", message: "SQL DETAIL secret", details: "secret" },
    { message: "permission denied for relation pos_sales" },
    {},
    null,
    undefined,
    "boom",
    42,
  ];
  for (const input of cases) {
    const mapped = mapPosError(input);
    assert.equal(mapped.code, "pos_unknown");
    assert.equal(mapped.messageKey, "pos_unknown");
    assert.equal("stockShort" in mapped && mapped.stockShort !== undefined, false);
    assert.equal(JSON.stringify(mapped).includes("secret"), false);
    assert.equal(JSON.stringify(mapped).includes("permission denied"), false);
  }
});

test("pos_stock_short with valid DETAIL returns camelCase stockShort", () => {
  const detail = JSON.stringify([
    { item_id: "i1", name: "Coffee", requested: "2", available: "1" },
    { item_id: "i2", name: "Tea", requested: 3, available: 0 },
  ]);
  const mapped = mapPosError({ hint: "pos_stock_short", details: detail });
  assert.equal(mapped.code, "pos_stock_short");
  assert.equal(mapped.messageKey, "pos_stock_short");
  assert.deepEqual(mapped.stockShort, [
    { itemId: "i1", name: "Coffee", requested: "2", available: "1" },
    { itemId: "i2", name: "Tea", requested: "3", available: "0" },
  ]);
});

test("pos_stock_short malformed detail keeps code but omits stockShort", () => {
  const bads = [
    "not json",
    "{}",
    "[]",
    JSON.stringify([{ item_id: "i1", name: "x", requested: "1" }]), // missing available
    JSON.stringify([{ item_id: 1, name: "x", requested: "1", available: "0" }]), // bad item_id type
    JSON.stringify(Array.from({ length: 201 }, (_, i) => ({ item_id: String(i), name: "x", requested: "1", available: "0" }))),
    null,
    123,
  ];
  for (const details of bads) {
    const mapped = mapPosError({ hint: "pos_stock_short", details });
    assert.equal(mapped.code, "pos_stock_short");
    assert.equal(mapped.messageKey, "pos_stock_short");
    assert.equal(mapped.stockShort, undefined);
  }
});

test("parsePosStockShortDetail never throws on odd inputs", () => {
  const inputs = [null, undefined, 0, "", "[]", "{}", "[1]", "not json", { details: [] }];
  for (const input of inputs) {
    assert.doesNotThrow(() => parsePosStockShortDetail(input));
  }
});

test("POS_EXTRA_ERROR_KEYS are present", () => {
  assert.deepEqual([...POS_EXTRA_ERROR_KEYS], ["pos_unknown", "not_allowed", "generic_error", "invalid_input"]);
});


test("logPosError logs only tag/code/hint and never leaks message/details", () => {
  const spy = mock.method(console, "error", () => {});
  try {
    logPosError("t", { code: "X", hint: "Y", message: "secret sql text", details: "secret detail" });
    assert.equal(spy.mock.calls.length, 1);
    const line = String(spy.mock.calls[0].arguments[0]);
    assert.equal(line, "[t] code=X hint=Y");
    assert.equal(line.includes("secret"), false);

    logPosError("t", null);
    logPosError("t", "oops");
    assert.equal(spy.mock.calls.length, 3);
    assert.equal(String(spy.mock.calls[1].arguments[0]), "[t] code=unknown hint=none");
    assert.equal(String(spy.mock.calls[2].arguments[0]), "[t] code=unknown hint=none");
  } finally {
    spy.mock.restore();
  }
});
