import assert from "node:assert/strict";
import test from "node:test";
import { formatPosImportWarningCode } from "../import-warning-label.ts";

test("formatPosImportWarningCode uses te.has when available", () => {
  const te = Object.assign((k: string) => `msg:${k}`, {
    has: (k: string) => k === "known_code",
  });
  assert.equal(formatPosImportWarningCode(te, "known_code", "fallback"), "msg:known_code");
  assert.equal(formatPosImportWarningCode(te, "missing_code", "fallback"), "fallback");
});

test("formatPosImportWarningCode falls back when te.has is unavailable", () => {
  const te = ((k: string) => {
    if (k === "known_code") return "Translated warning";
    return `PosImportErrors.${k}`;
  }) as ((k: string) => string) & { has?: (k: string) => boolean };
  assert.equal(formatPosImportWarningCode(te, "known_code", "fallback"), "Translated warning");
  assert.equal(formatPosImportWarningCode(te, "missing_code", "fallback"), "fallback");
});

test("formatPosImportWarningCode never returns raw translation path", () => {
  const te = Object.assign((k: string) => `PosImportErrors.${k}`, {
    has: () => false,
  });
  assert.equal(
    formatPosImportWarningCode(te, "pos_import_draft_incomplete", "Unknown import warning"),
    "Unknown import warning",
  );
});
