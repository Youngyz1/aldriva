/**
 * lib/ai/__tests__/greeting.test.cjs
 *
 * Commit 14c: isGreetingOnly (lib/ai/greeting.ts) is the narrow classifier
 * behind the organizer engine's deterministic greeting short-circuit.
 * Narrow by design, same philosophy as isNoteCommand/isHoursCancelMessage:
 * true only when the WHOLE message is nothing but a greeting or small
 * talk; false the instant anything else is present, so a message that
 * also asks for real data is never caught here.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../..");
const originalResolveFilename = Module._resolveFilename;
require.extensions[".ts"] = function compileTs(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const { isGreetingOnly } = require("@/lib/ai/greeting.ts");

test("isGreetingOnly: English greetings, thanks, and small talk are all true", () => {
  const trueCases = [
    "hi",
    "Hi",
    "HI",
    "hi!",
    "hi!!!",
    "hello",
    "hello.",
    "hey",
    "hey there",
    "hiya",
    "yo",
    "howdy",
    "good morning",
    "good afternoon",
    "good evening",
    "good day",
    "thanks",
    "Thanks!",
    "thank you",
    "thanks a lot",
    "thank you very much",
    "thanks so much",
    "many thanks",
    "much appreciated",
    "appreciate it",
    "how are you",
    "how are you?",
    "how are you doing",
    "how's it going",
    "hows it going",
  ];
  for (const message of trueCases) {
    assert.equal(isGreetingOnly(message), true, `isGreetingOnly("${message}") must be true`);
  }
});

test("isGreetingOnly: French greetings and thanks (bonjour, salut, merci) are true", () => {
  const trueCases = [
    "bonjour",
    "Bonjour",
    "Bonjour!",
    "salut",
    "Salut",
    "bonsoir",
    "coucou",
    "merci",
    "Merci!",
    "merci beaucoup",
    "merci bien",
    "ca va",
    "ça va",
    "comment ca va",
    "comment ça va",
    "comment allez vous",
  ];
  for (const message of trueCases) {
    assert.equal(isGreetingOnly(message), true, `isGreetingOnly("${message}") must be true`);
  }
});

test("isGreetingOnly: chained small talk (comma/and/et separated) is still true", () => {
  const trueCases = [
    "hi, thanks",
    "hello, how are you",
    "hi and thanks",
    "bonjour et merci",
    "salut, merci beaucoup",
    "hi there, thanks a lot",
  ];
  for (const message of trueCases) {
    assert.equal(isGreetingOnly(message), true, `isGreetingOnly("${message}") must be true`);
  }
});

test("isGreetingOnly: mixed messages (a greeting PLUS a real request) are false", () => {
  const falseCases = [
    "hi, what's our revenue?",
    "hi, what's our revenue this month?",
    "hello, show me today's orders",
    "hi can you show me the menu",
    "thanks, can you also check our bookings",
    "bonjour, quel est notre revenu ce mois",
    "hi there, I need a promo code",
    "hey, mark the burger sold out",
  ];
  for (const message of falseCases) {
    assert.equal(isGreetingOnly(message), false, `isGreetingOnly("${message}") must be false`);
  }
});

test("isGreetingOnly: ordinary real requests (no greeting at all) are false", () => {
  const falseCases = [
    "What are our latest recent orders and their current status?",
    "what is our revenue this month",
    "close on sundays",
    "Remember that we close on Sundays",
    "mark the burger sold out",
    "",
    "   ",
    "...",
    "?",
  ];
  for (const message of falseCases) {
    assert.equal(isGreetingOnly(message), false, `isGreetingOnly("${message}") must be false`);
  }
});
