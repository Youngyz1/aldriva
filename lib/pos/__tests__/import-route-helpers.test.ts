import assert from "node:assert/strict";
import test from "node:test";

import { readCsvBody, parseJsonBody, rpcErrorResponse, POS_IMPORT_MAX_BYTES } from "../import-route-pure.ts";

test("readCsvBody rejects oversized body with 413", async () => {
  const bytes = new Uint8Array(POS_IMPORT_MAX_BYTES + 1);
  const req = new Request("http://localhost", { method: "POST", body: bytes });
  const res = await readCsvBody(req);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.response.status, 413);
    const body = await res.response.json();
    assert.equal(body.code, "file_too_large");
  }
});

test("readCsvBody rejects empty body", async () => {
  const req = new Request("http://localhost", { method: "POST", body: new Uint8Array() });
  const res = await readCsvBody(req);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.response.status, 400);
});

test("parseJsonBody rejects invalid JSON", async () => {
  const req = new Request("http://localhost", { method: "POST", body: "not json", headers: { "Content-Type": "application/json" } });
  const res = await parseJsonBody(req);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.response.status, 400);
});

test("rpcErrorResponse maps known hints and hides SQL text", async () => {
  const res = rpcErrorResponse({ hint: "pos_settings_missing", message: "SECRET SQL" });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.code, "pos_settings_missing");
  assert.equal(body.messageKey, "pos_settings_missing");
  assert.equal(body.error, "Import request failed.");
  assert.equal(JSON.stringify(body).includes("SECRET SQL"), false);
});

test("rpcErrorResponse maps forbidden to 403", async () => {
  const res = rpcErrorResponse({ hint: "pos_forbidden" });
  assert.equal(res.status, 403);
});
