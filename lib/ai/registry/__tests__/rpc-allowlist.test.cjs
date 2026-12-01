/**
 * lib/ai/registry/__tests__/rpc-allowlist.test.cjs
 *
 * The registry's RPC executor is allowlist-only. This test asserts no
 * allowlisted name is shaped like money movement or reversal, independent
 * of what the allowlist currently contains — adding a forbidden-shaped name
 * later must fail this test, not just rely on review discipline.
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

const {
  ALLOWED_RPC_FUNCTIONS,
  FORBIDDEN_RPC_NAME_PATTERN,
  isRpcAllowed,
} = require("@/lib/ai/registry/rpc-allowlist");

test("rpc allowlist: no allowlisted function name matches the forbidden pattern", () => {
  const offenders = ALLOWED_RPC_FUNCTIONS.filter((name) => FORBIDDEN_RPC_NAME_PATTERN.test(name));
  assert.deepEqual(offenders, [], `forbidden-shaped RPC names found in the allowlist: ${offenders.join(", ")}`);
});

test("rpc allowlist: isRpcAllowed is false for anything not explicitly listed", () => {
  assert.equal(isRpcAllowed("request_payout"), false);
  assert.equal(isRpcAllowed("record_refund_payment"), false);
  assert.equal(isRpcAllowed("cancel_payout_for_tenant"), false);
  assert.equal(isRpcAllowed("not_a_real_function"), false);
});

test("rpc allowlist: known-safe overview rollups are allowed", () => {
  assert.equal(isRpcAllowed("overview_catalog_counts"), true);
  assert.equal(isRpcAllowed("overview_sales_rollup"), true);
});

test("rpc allowlist: a hypothetical forbidden-shaped addition would be caught", () => {
  // Guards the guard: confirms the regex itself actually matches the shapes it claims to.
  assert.ok(FORBIDDEN_RPC_NAME_PATTERN.test("request_payout"));
  assert.ok(FORBIDDEN_RPC_NAME_PATTERN.test("issue_refund"));
  assert.ok(FORBIDDEN_RPC_NAME_PATTERN.test("record_customer_payment"));
  assert.ok(FORBIDDEN_RPC_NAME_PATTERN.test("cancel_payout"));
  assert.ok(!FORBIDDEN_RPC_NAME_PATTERN.test("overview_catalog_counts"));
});
