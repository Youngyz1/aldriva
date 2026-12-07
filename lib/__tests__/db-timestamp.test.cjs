const test = require("node:test");
const assert = require("node:assert/strict");

const modPromise = import("../db-timestamp.mjs");

test("no-offset ISO string is treated as UTC", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T07:59:16");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("space-separated string is treated as UTC", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07 07:59:16");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("string with Z is parsed as is", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T07:59:16Z");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("string with +01:00 offset is parsed as is", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T08:59:16+01:00");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("6-digit fractional seconds are handled", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T07:59:16.895541");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.895Z");
});

test("trailing +00 offset is parsed as-is (no Z appended)", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-06 23:03:58.481679+00");
  assert.equal(d.toISOString(), "2026-12-06T23:03:58.481Z");
});

test("trailing +0100 offset is parsed as-is", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T08:59:16+0100");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("trailing -05:00 offset is parsed as-is", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T02:59:16-05:00");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("bare date is still parsed as UTC midnight (same instant)", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07");
  assert.equal(d.toISOString(), "2026-12-07T00:00:00.000Z");
});

test("timeAgo-style check: 3 minutes not 1 hour regardless of TZ", async () => {
  const { parseDbTimestamp } = await modPromise;
  const date = parseDbTimestamp("2026-12-07T07:59:16.895541");
  const now = new Date("2026-12-07T08:03:00Z");
  const seconds = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 1000));
  const minutes = Math.floor(seconds / 60);
  assert.equal(minutes, 3);
});

test("space-separated no-offset fractional seconds are treated as UTC", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07 07:59:16.895541");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.895Z");
});

test("bare date equals new Date(date) instant (UTC midnight, no Z appended)", async () => {
  const { parseDbTimestamp } = await modPromise;
  const value = "2026-12-07";
  const d = parseDbTimestamp(value);
  assert.equal(d.getTime(), new Date(value).getTime());
  assert.equal(d.toISOString(), "2026-12-07T00:00:00.000Z");
});

test("short positive offset +05 is parsed as a timezone designator", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T12:59:16+05");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("short negative offset -05 is parsed as a timezone designator", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T02:59:16-05");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("compact negative offset -0500 is parsed as a timezone designator", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T02:59:16-0500");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("lowercase z is parsed as UTC", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("2026-12-07T07:59:16z");
  assert.equal(d.toISOString(), "2026-12-07T07:59:16.000Z");
});

test("empty string returns Invalid Date and does not throw", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("");
  assert.ok(Number.isNaN(d.getTime()));
});

test("null returns Invalid Date and does not throw", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp(null);
  assert.ok(Number.isNaN(d.getTime()));
});

test("undefined returns Invalid Date and does not throw", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp(undefined);
  assert.ok(Number.isNaN(d.getTime()));
});

test("garbage input returns Invalid Date and does not throw", async () => {
  const { parseDbTimestamp } = await modPromise;
  const d = parseDbTimestamp("not-a-timestamp");
  assert.ok(Number.isNaN(d.getTime()));
});
