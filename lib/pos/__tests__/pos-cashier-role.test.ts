import assert from "node:assert/strict";
import test from "node:test";

import { mapEnsureCashierRoleResult } from "../cashier-role.ts";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

function valid() {
  return {
    role_id: VALID_UUID,
    created: true,
    role_active: true,
    keys_added: ["pos.view", "pos.sell"],
    extra_keys: [],
  };
}

test("mapEnsureCashierRoleResult accepts a valid result", () => {
  assert.deepEqual(mapEnsureCashierRoleResult(valid()), {
    roleId: VALID_UUID,
    created: true,
    roleActive: true,
    keysAdded: ["pos.view", "pos.sell"],
    extraKeys: [],
  });
});

test("mapEnsureCashierRoleResult accepts valid result with empty arrays and false booleans", () => {
  const data = { ...valid(), created: false, role_active: false, keys_added: [], extra_keys: [] };
  assert.deepEqual(mapEnsureCashierRoleResult(data), {
    roleId: VALID_UUID,
    created: false,
    roleActive: false,
    keysAdded: [],
    extraKeys: [],
  });
});

test("mapEnsureCashierRoleResult rejects role_id that is not a uuid", () => {
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), role_id: "not-a-uuid" }), null);
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), role_id: "" }), null);
});

test("mapEnsureCashierRoleResult rejects missing fields", () => {
  const base = valid();
  for (const key of ["role_id", "created", "role_active", "keys_added", "extra_keys"]) {
    const copy = { ...base } as Record<string, unknown>;
    delete copy[key];
    assert.equal(mapEnsureCashierRoleResult(copy), null, `missing ${key}`);
  }
});

test("mapEnsureCashierRoleResult rejects wrong types", () => {
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), created: "true" }), null);
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), role_active: 1 }), null);
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), keys_added: {} }), null);
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), extra_keys: "pos.view" }), null);
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), role_id: 123 }), null);
});

test("mapEnsureCashierRoleResult rejects arrays with non-strings", () => {
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), keys_added: ["pos.view", 1] }), null);
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), extra_keys: [null] }), null);
  assert.equal(mapEnsureCashierRoleResult({ ...valid(), keys_added: ["pos.view", "pos.sell", false] }), null);
});

test("mapEnsureCashierRoleResult rejects null/array/string/non-object input", () => {
  assert.equal(mapEnsureCashierRoleResult(null), null);
  assert.equal(mapEnsureCashierRoleResult(undefined), null);
  assert.equal(mapEnsureCashierRoleResult([]), null);
  assert.equal(mapEnsureCashierRoleResult("x"), null);
  assert.equal(mapEnsureCashierRoleResult(42), null);
});
