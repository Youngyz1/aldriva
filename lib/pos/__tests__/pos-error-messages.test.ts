import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { POS_ERROR_HINTS, POS_EXTRA_ERROR_KEYS } from "../errors.ts";

function readJson(file: string): any {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

test("PosErrors namespace exists in en and fr with exact key set", () => {
  const root = process.cwd();
  const en = readJson(path.join(root, "messages/en.json"));
  const fr = readJson(path.join(root, "messages/fr.json"));
  assert.ok(en.PosErrors && typeof en.PosErrors === "object");
  assert.ok(fr.PosErrors && typeof fr.PosErrors === "object");

  const expected = [...POS_ERROR_HINTS, ...POS_EXTRA_ERROR_KEYS].sort();
  const enKeys = Object.keys(en.PosErrors).sort();
  const frKeys = Object.keys(fr.PosErrors).sort();
  assert.deepEqual(enKeys, expected);
  assert.deepEqual(frKeys, expected);
  assert.deepEqual(enKeys, frKeys);
});

test("PosErrors values are non-empty strings and fr differs from en", () => {
  const root = process.cwd();
  const en = readJson(path.join(root, "messages/en.json"));
  const fr = readJson(path.join(root, "messages/fr.json"));
  const keys = Object.keys(en.PosErrors).sort();
  const same: string[] = [];
  for (const key of keys) {
    const ev = en.PosErrors[key];
    const fv = fr.PosErrors[key];
    assert.equal(typeof ev, "string", `en ${key} type`);
    assert.equal(typeof fv, "string", `fr ${key} type`);
    assert.ok(ev.trim().length > 0, `en ${key} empty`);
    assert.ok(fv.trim().length > 0, `fr ${key} empty`);
    if (ev === fv) same.push(key);
  }
  console.log("POS_ERRORS_SAME_EN_FR=" + JSON.stringify(same));
  // French must not be identical to English for every key.
  assert.ok(same.length < keys.length, "fr values must not all be identical to en");
  // Print any exceptions for review.
  if (same.length > 0) {
    console.log("POS_ERRORS_SAME_EN_FR_COUNT=" + same.length);
  }
});
