/**
 * lib/ai/__tests__/organizer-hours-intent.test.cjs
 *
 * Unit tests for the deterministic store-hours intent parser
 * (lib/ai/organizer-hours-intent.ts). Pure functions — no mocking needed.
 *
 * Covers the live chat failures this parser was built to fix:
 *   "Open sundays from 10 in the morning to 10 pm" -> was refused with a canned message
 *   "yes i want to open it so assist me"           -> was "Assistant turn failed."
 *   "change open our on sunday from 12 to 10"      -> was proposed as 10:00-23:00
 */
"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../..");
require.extensions[".ts"] = function compileTs(module, filename) {
  const source = require("node:fs").readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const {
  parseHoursIntent,
  parseTimeToken,
  parseTimeRange,
  isHoursCancelMessage,
  mightBeHoursEdit,
} = require("@/lib/ai/organizer-hours-intent.ts");

const ALL_OPEN = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

// ── Item 1: deterministic intent detection ──────────────────────────────────

test("'what are our hours' creates no proposal (question, not an instruction)", () => {
  const r = parseHoursIntent("what are our hours", null, ALL_OPEN);
  assert.equal(r.kind, "none");
});

test("'change hours to 9 to 5' applies to every open day, closed days untouched", () => {
  const openSubset = ["mon", "tue", "wed", "thu", "fri"]; // sat/sun closed
  const r = parseHoursIntent("change hours to 9 to 5", null, openSubset);
  assert.equal(r.kind, "proposal");
  assert.deepEqual(Object.keys(r.changedHours).sort(), ["fri", "mon", "thu", "tue", "wed"]);
  for (const day of openSubset) {
    assert.deepEqual(r.changedHours[day], { open: "09:00", close: "17:00" });
  }
  assert.ok(!("sat" in r.changedHours) && !("sun" in r.changedHours), "closed days must stay untouched");
});

test("'change only mondays 09 to 5' applies to Monday only", () => {
  const r = parseHoursIntent("change only mondays 09 to 5", null, ALL_OPEN);
  assert.equal(r.kind, "proposal");
  assert.deepEqual(Object.keys(r.changedHours), ["mon"]);
  assert.deepEqual(r.changedHours.mon, { open: "09:00", close: "17:00" });
});

test("'change only mondays' (no time) creates no proposal and asks what time", () => {
  const r = parseHoursIntent("change only mondays", null, ALL_OPEN);
  assert.equal(r.kind, "ask");
  assert.match(r.question, /what time/i);
  assert.match(r.question, /monday/i);
});

test("'close on sundays' marks Sunday closed", () => {
  const r = parseHoursIntent("close on sundays", null, ALL_OPEN);
  assert.equal(r.kind, "proposal");
  assert.deepEqual(r.changedHours, { sun: { closed: true } });
});

test("'Open sundays from 10 in the morning to 10 pm' proposes Sunday 10:00-22:00", () => {
  const r = parseHoursIntent("Open sundays from 10 in the morning to 10 pm", null, ALL_OPEN);
  assert.equal(r.kind, "proposal");
  assert.deepEqual(r.changedHours, { sun: { open: "10:00", close: "22:00" } });
});

test("'yes i want to open it so assist me' after that message reuses the same proposal, no error", () => {
  const prior = "Open sundays from 10 in the morning to 10 pm";
  const r = parseHoursIntent("yes i want to open it so assist me", prior, ALL_OPEN);
  assert.equal(r.kind, "proposal");
  assert.deepEqual(r.changedHours, { sun: { open: "10:00", close: "22:00" } });
});

test("a bare affirmation with no qualifying prior hours instruction creates no proposal (never hijacks an unrelated 'yes')", () => {
  const r1 = parseHoursIntent("yes do it", null, ALL_OPEN);
  assert.equal(r1.kind, "none");
  const r2 = parseHoursIntent("yes that's right", "how much revenue did we make this month", ALL_OPEN);
  assert.equal(r2.kind, "none");
});

test("'cancel the last change' / 'never mind' create no proposal and point to Dismiss", () => {
  assert.equal(parseHoursIntent("cancel the last change", null, ALL_OPEN).kind, "cancel");
  assert.equal(parseHoursIntent("never mind", null, ALL_OPEN).kind, "cancel");
  assert.equal(isHoursCancelMessage("cancel the last change"), true);
  assert.equal(isHoursCancelMessage("never mind"), true);
  assert.equal(isHoursCancelMessage("close on sundays"), false);
});

test("the real garbled transcript message parses correctly: 'change open our on sunday from 12 to 10' -> 12:00-22:00", () => {
  const r = parseHoursIntent("change open our on sunday from 12 to 10", null, ALL_OPEN);
  assert.equal(r.kind, "proposal");
  assert.deepEqual(r.changedHours, { sun: { open: "12:00", close: "22:00" } });
});

test("'close at 9pm' with no day named is not treated as closing the whole business (digit means a time, not { closed: true })", () => {
  const r = parseHoursIntent("close at 9pm", null, ALL_OPEN);
  assert.notDeepEqual(r, { kind: "proposal", changedHours: { mon: { closed: true } } });
});

test("mightBeHoursEdit: true for a direct edit instruction, true for a qualifying follow-up, false for an unrelated reply", () => {
  assert.equal(mightBeHoursEdit("close on sundays", null), true);
  assert.equal(
    mightBeHoursEdit("yes i want to open it so assist me", "Open sundays from 10 in the morning to 10 pm"),
    true
  );
  assert.equal(mightBeHoursEdit("yes that's right", "how much revenue did we make this month"), false);
  assert.equal(mightBeHoursEdit("what are our hours", null), false);
  assert.equal(mightBeHoursEdit("cancel the last change", null), false, "cancel is handled separately, not as an edit attempt");
});

// ── Item 2: deterministic time parsing ──────────────────────────────────────

test("parseTimeToken: 9, 9am, 09:00, 5pm, 17:00, '10 in the morning', '10 pm'", () => {
  assert.deepEqual(parseTimeToken("9"), { hour: 9, minute: 0, explicit: false });
  assert.deepEqual(parseTimeToken("9am"), { hour: 9, minute: 0, explicit: true });
  assert.deepEqual(parseTimeToken("09:00"), { hour: 9, minute: 0, explicit: true });
  assert.deepEqual(parseTimeToken("5pm"), { hour: 17, minute: 0, explicit: true });
  assert.deepEqual(parseTimeToken("17:00"), { hour: 17, minute: 0, explicit: true });
  assert.deepEqual(parseTimeToken("10 in the morning"), { hour: 10, minute: 0, explicit: true });
  assert.deepEqual(parseTimeToken("10 pm"), { hour: 22, minute: 0, explicit: true });
});

test("parseTimeRange: '12 to 10' -> 12:00-22:00 (close rolls +12h when ambiguous and <= open)", () => {
  assert.deepEqual(parseTimeRange("12 to 10"), { kind: "range", open: "12:00", close: "22:00" });
});

test("parseTimeRange: '9 to 7' -> 09:00-19:00", () => {
  assert.deepEqual(parseTimeRange("9 to 7"), { kind: "range", open: "09:00", close: "19:00" });
});

test("parseTimeRange: a single time with no clear open/close role is ambiguous", () => {
  assert.deepEqual(parseTimeRange("9am"), { kind: "ambiguous" });
});

test("a model-invented close time that the owner never said is never used — no proposal", () => {
  // The owner only said a day and an open time; no closing time appears anywhere in their
  // words. Even if a model's tool-call arguments guessed a close time, proposeStoreHours
  // ignores args entirely and the parser alone decides — here it cannot find a complete
  // range, so there is no proposal.
  const r = parseHoursIntent("open on mondays at 9am", null, ALL_OPEN);
  assert.notEqual(r.kind, "proposal");
});
