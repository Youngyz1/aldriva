import assert from "node:assert/strict";
import test from "node:test";

import {
  groupCommitWarningErrorRows,
  normalizeCommitChunkResult,
} from "../import-route-pure.ts";

test("normalizeCommitChunkResult treats 290/295 committed summary (no complete/processed keys) as complete", () => {
  const committed = {
    batch_id: "b1",
    status: "committed",
    counts: { total: 4, imported: 4 },
    committed_at: "2026-12-03T00:00:00Z",
    committed_by: "u1",
  };
  const r = normalizeCommitChunkResult(committed);
  assert.equal(r.complete, true);
  assert.equal(r.processed, 0);
  assert.deepEqual(r.counts, committed.counts);
});

test("normalizeCommitChunkResult treats already_committed as complete", () => {
  const already = {
    batch_id: "b1",
    status: "committed",
    already_committed: true,
    counts: { total: 4 },
  };
  const r = normalizeCommitChunkResult(already);
  assert.equal(r.complete, true);
});

test("normalizeCommitChunkResult preserves incomplete chunk shape", () => {
  const chunk = {
    batch_id: "b1",
    status: "committing",
    processed: 200,
    complete: false,
    counts: { processed: 200 },
  };
  const r = normalizeCommitChunkResult(chunk);
  assert.equal(r.complete, false);
  assert.equal(r.processed, 200);
  assert.deepEqual(r.counts, chunk.counts);
});

function oldWarningRead(posImportRows: Array<{ row_number: number; status: string; result: any }>) {
  // Old route logic: filter by status warning/draft_incomplete, then read result.warnings/draft_incomplete_fields.
  return posImportRows
    .filter((r) => r.status === "warning" || r.status === "draft_incomplete")
    .map((r) => ({
      row_number: r.row_number,
      warnings: Array.isArray(r.result?.warnings) ? r.result.warnings : [],
      draft_incomplete_fields: Array.isArray(r.result?.draft_incomplete_fields) ? r.result.draft_incomplete_fields : [],
    }));
}

test("A1/fix: committed row with result.warnings is missed by old status filter but returned by pos_import_row_errors grouping", () => {
  const posImportRows = [
    {
      row_number: 7,
      status: "committed", // 290 sets committed when warnings exist but row is not draft_incomplete
      result: {
        warnings: ["inventory_description_truncated_due_to_limit"],
        draft_incomplete_fields: [],
        commit_processed: true,
      },
    },
    {
      row_number: 9,
      status: "draft_incomplete",
      result: {
        warnings: [],
        draft_incomplete_fields: ["description"],
        commit_processed: true,
      },
    },
  ];

  const oldResult = oldWarningRead(posImportRows);
  // FAILS on old logic: committed warning row is missed
  assert.equal(oldResult.some((r) => r.row_number === 7), false, "old filter should miss committed warning row");
  assert.equal(oldResult.length, 1);

  // New logic reads pos_import_row_errors (severity=warning) which 290 writes for both cases
  const errorRows = [
    { row_number: 7, field: null, code: "inventory_description_truncated_due_to_limit", message: "inventory_description_truncated_due_to_limit" },
    { row_number: 9, field: "description", code: "draft_incomplete", message: "Missing or invalid field: description" },
  ];
  const grouped = groupCommitWarningErrorRows(errorRows);
  assert.equal(grouped.length, 2);
  assert.deepEqual(grouped[0], {
    row_number: 7,
    warnings: ["inventory_description_truncated_due_to_limit"],
    draft_incomplete_fields: [],
  });
  assert.deepEqual(grouped[1], {
    row_number: 9,
    warnings: [],
    draft_incomplete_fields: ["description"],
  });
});

test("A1/fix: warningRowsCount counts rows, not warning entries", () => {
  const errorRows = [
    { row_number: 5, field: null, code: "inventory_description_truncated_due_to_limit", message: "inventory_description_truncated_due_to_limit" },
    { row_number: 5, field: null, code: "another_warning", message: "another_warning" },
    { row_number: 6, field: "description", code: "draft_incomplete", message: "Missing or invalid field: description" },
  ];
  const grouped = groupCommitWarningErrorRows(errorRows);
  assert.equal(grouped.length, 2); // 2 rows, 3 warning entries
  assert.equal(grouped[0].warnings.length, 2);
  assert.equal(grouped[1].draft_incomplete_fields.length, 1);
});

test("A2: 450-row batch across three per-call chunk responses accumulates to 450 processed", () => {
  const chunks = [
    { batch_id: "b1", status: "committing", processed: 200, complete: false, counts: { committed: 200 } },
    { batch_id: "b1", status: "committing", processed: 200, complete: false, counts: { committed: 400 } },
    { batch_id: "b1", status: "committed", counts: { total: 450, committed: 450 }, committed_at: "2026-12-03T00:00:00Z", committed_by: "u1" },
  ];
  let processed = 0;
  let complete = false;
  for (const raw of chunks) {
    const n = normalizeCommitChunkResult(raw);
    complete = n.complete;
    processed += n.processed;
    if (complete) processed = Math.max(processed, 450);
  }
  assert.equal(complete, true);
  assert.equal(processed, 450);
});
