/**
 * lib/ai/registry/__tests__/column-policy.test.cjs
 *
 * The denylist is the structural backstop behind every registry entry's
 * safeColumns list: money, personal-data, and token-shaped columns are
 * refused unless explicitly reviewed. This test exercises the matcher
 * directly; organizer-ai-proposals-schema-contract.test.cjs exercises it
 * against the actual registry contents.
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

const { isColumnDenylisted, findDenylistedColumns } = require("@/lib/ai/registry/column-policy");

test("column policy: money-shaped columns are denylisted", () => {
  assert.equal(isColumnDenylisted("orders", "price"), true);
  assert.equal(isColumnDenylisted("rental_bookings", "rental_amount"), true);
  assert.equal(isColumnDenylisted("promo_codes", "fixed_off_minor"), true);
  assert.equal(isColumnDenylisted("orders", "currency"), true);
});

test("column policy: personal-data-shaped columns are denylisted", () => {
  assert.equal(isColumnDenylisted("orders", "customer_email"), true);
  assert.equal(isColumnDenylisted("orders", "customer_phone"), true);
  assert.equal(isColumnDenylisted("profiles", "email"), true);
});

test("column policy: token/secret-shaped columns are denylisted", () => {
  assert.equal(isColumnDenylisted("anything", "lookup_token"), true);
  assert.equal(isColumnDenylisted("anything", "tracking_token"), true);
  assert.equal(isColumnDenylisted("anything", "share_token"), true);
  assert.equal(isColumnDenylisted("anything", "token"), true);
  assert.equal(isColumnDenylisted("anything", "token_hash"), true);
  assert.equal(isColumnDenylisted("products", "stripe_price_id"), true);
});

test("column policy: ordinary text/status/scope columns are not denylisted", () => {
  assert.equal(isColumnDenylisted("menu_items", "name"), false);
  assert.equal(isColumnDenylisted("menu_items", "is_sold_out"), false);
  assert.equal(isColumnDenylisted("menu_items", "organizer_id"), false);
  assert.equal(isColumnDenylisted("menu_items", "updated_at"), false);
});

test("column policy: findDenylistedColumns returns only the offenders", () => {
  const offenders = findDenylistedColumns("orders", [
    "id",
    "status",
    "customer_email",
    "total_amount",
    "created_at",
  ]);
  assert.deepEqual(offenders.sort(), ["customer_email", "total_amount"]);
});

test("column policy: a reviewed exception overrides the denylist for that exact table.column", () => {
  // menu_items.price is the first real reviewed exception (added when searchMenu was
  // ported onto the registry, commit 2) — a public catalog listing price, not a
  // payment/order amount. Without the exception it would match the /^price$/ pattern.
  assert.equal(isColumnDenylisted("menu_items", "price"), false, "menu_items.price has a reviewed exception");
  // The same column name on a different, unreviewed table must still be denylisted —
  // the exception is scoped to the exact table.column pair, never the bare column name.
  assert.equal(isColumnDenylisted("some_other_table", "price"), true, "the exception must not apply table-wide");
});

test("column policy: every current reviewed exception is documented and non-empty", () => {
  const policy = require("@/lib/ai/registry/column-policy");
  assert.ok(policy.REVIEWED_COLUMN_EXCEPTIONS.size > 0, "at least one exception exists once a registry port needs it");
  for (const key of policy.REVIEWED_COLUMN_EXCEPTIONS) {
    assert.match(key, /^\w+\.\w+$/, `exception key '${key}' must be in 'table.column' form`);
  }
});
