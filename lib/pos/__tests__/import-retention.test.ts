import assert from "node:assert/strict";
import test from "node:test";

import { isLiveRetention } from "../retention.ts";

function req(url: string) {
  return { nextUrl: new URL(url) };
}

test("retention is dry-run by default", () => {
  const prev = process.env.ENABLE_POS_IMPORT_RETENTION_DELETE;
  delete process.env.ENABLE_POS_IMPORT_RETENTION_DELETE;
  try {
    assert.equal(isLiveRetention(req("https://example.com/api/cron/pos-import-retention")), false);
    assert.equal(isLiveRetention(req("https://example.com/api/cron/pos-import-retention?live=1")), false);
  } finally {
    if (prev === undefined) delete process.env.ENABLE_POS_IMPORT_RETENTION_DELETE;
    else process.env.ENABLE_POS_IMPORT_RETENTION_DELETE = prev;
  }
});

test("retention is live only with ?live=1 and env flag", () => {
  const prev = process.env.ENABLE_POS_IMPORT_RETENTION_DELETE;
  process.env.ENABLE_POS_IMPORT_RETENTION_DELETE = "1";
  try {
    assert.equal(isLiveRetention(req("https://example.com/api/cron/pos-import-retention?live=1")), true);
    assert.equal(isLiveRetention(req("https://example.com/api/cron/pos-import-retention")), false);
  } finally {
    if (prev === undefined) delete process.env.ENABLE_POS_IMPORT_RETENTION_DELETE;
    else process.env.ENABLE_POS_IMPORT_RETENTION_DELETE = prev;
  }
});

test("retention live override is respected", () => {
  const prev = process.env.ENABLE_POS_IMPORT_RETENTION_DELETE;
  delete process.env.ENABLE_POS_IMPORT_RETENTION_DELETE;
  try {
    assert.equal(isLiveRetention(req("https://example.com/api/cron/pos-import-retention"), true), true);
    assert.equal(isLiveRetention(req("https://example.com/api/cron/pos-import-retention?live=1"), false), false);
  } finally {
    if (prev === undefined) delete process.env.ENABLE_POS_IMPORT_RETENTION_DELETE;
    else process.env.ENABLE_POS_IMPORT_RETENTION_DELETE = prev;
  }
});
