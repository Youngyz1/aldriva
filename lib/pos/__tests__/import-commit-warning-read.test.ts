import assert from "node:assert/strict";
import test from "node:test";
import { readCommitWarningRows } from "../import-route-pure.ts";

test("readCommitWarningRows returns grouped warning rows", async () => {
  const result = await readCommitWarningRows(async () => ({
    data: [
      { row_number: 2, field: "description", code: "draft_incomplete", message: "Missing or invalid field: description" },
      { row_number: 2, field: null, code: "unknown_service_category", message: "unknown_service_category" },
    ],
    error: null,
  }));
  assert.equal(result.warningsUnavailable, false);
  assert.equal(result.warningRowsCount, 1);
  assert.deepEqual(result.warningRows, [
    { row_number: 2, warnings: ["unknown_service_category"], draft_incomplete_fields: ["description"] },
  ]);
});

test("readCommitWarningRows reports warningsUnavailable on read error", async () => {
  let calls = 0;
  const result = await readCommitWarningRows(async () => {
    calls += 1;
    return { data: null, error: { message: "db read failed" } };
  });
  assert.equal(calls, 1);
  assert.equal(result.warningsUnavailable, true);
  assert.equal(result.warningRowsCount, 0);
  assert.deepEqual(result.warningRows, []);
});
