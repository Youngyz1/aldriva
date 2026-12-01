/**
 * lib/ai/__tests__/organizer-ai-chat-18d.test.cjs
 *
 * Commit 18d: Remove the card look from OrganizerAiChat:
 * - Root has no border or rounded classes and breaks out of org layout padding
 * - Header back arrow and business name are hidden below lg
 * - Assistant replies are plain text (no border/card), user messages keep bubbles
 * - EN and FR composer placeholders are short and distinct
 * - CHAT_UI EN/FR key parity still holds
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../..");

require.extensions[".ts"] = function compileTs(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const { CHAT_UI } = require(path.join(ROOT, "lib/ai/chat-ui-helpers.ts"));

const chatSource = fs.readFileSync(
  path.join(ROOT, "components/dashboard/ai/OrganizerAiChat.tsx"),
  "utf8"
);

test("18d: chat root has no border or rounded classes and uses flex-1 full-bleed layout", () => {
  const rootMatch = chatSource.match(/return \(\s*<div[^>]*className="([^"]+)">/);
  assert.ok(rootMatch, "OrganizerAiChat root div must have a className string");
  const rootClasses = rootMatch[1];

  assert.ok(!/\bborder\b|\bborder-/.test(rootClasses), "root must not have border classes");
  assert.ok(!/\brounded\b|\brounded-/.test(rootClasses), "root must not have rounded classes");
  assert.ok(!/\bbg-card\b/.test(rootClasses), "root must not have bg-card");
  assert.match(rootClasses, /\bflex-1\b/);
  assert.match(rootClasses, /\bmin-h-0\b/);
});

test("18d: header back arrow and business name are hidden below lg", () => {
  const backLinkMatch = chatSource.match(
    /<Link\s+href=\{`\/dashboard\/org\/\$\{orgId\}`\}\s+aria-label=\{t\.backLabel\}\s+className="([^"]+)"/
  );
  assert.ok(backLinkMatch, "back link must remain in OrganizerAiChat header");
  assert.match(backLinkMatch[1], /\bhidden\b/);
  assert.match(backLinkMatch[1], /\blg:inline-flex\b/);

  const businessNameMatch = chatSource.match(
    /\{businessName && \(\s*<span className="([^"]+)">/
  );
  assert.ok(businessNameMatch, "businessName span must remain in OrganizerAiChat header");
  assert.match(businessNameMatch[1], /\bhidden\b/);
  assert.match(businessNameMatch[1], /\blg:inline\b/);
});

test("18d: assistant replies are plain text without border/card while user messages keep rounded bubbles", () => {
  const msgBubbleMatch = chatSource.match(
    /max-w-\[85%\] text-sm leading-relaxed[\s\S]*?m\.role === "user"\s*\?\s*"([^"]+)"\s*:\s*"([^"]+)"/
  );
  assert.ok(msgBubbleMatch, "message role class branch must exist");
  const [, userClasses, assistantClasses] = msgBubbleMatch;
  assert.match(userClasses, /\brounded-2xl\b/);
  assert.ok(!/\bborder\b|\bbg-card\b|\brounded/.test(assistantClasses));
});

test("18d: EN and FR placeholders are short, different, and CHAT_UI key parity holds", () => {
  assert.deepEqual(Object.keys(CHAT_UI.en).sort(), Object.keys(CHAT_UI.fr).sort());

  assert.equal(CHAT_UI.en.composerPlaceholder, "Ask your assistant anything");
  assert.equal(CHAT_UI.fr.composerPlaceholder, "Posez une question à l'assistant");
  assert.notEqual(CHAT_UI.en.composerPlaceholder, CHAT_UI.fr.composerPlaceholder);
  assert.ok(CHAT_UI.en.composerPlaceholder.length <= 35);
  assert.ok(CHAT_UI.fr.composerPlaceholder.length <= 35);
});
