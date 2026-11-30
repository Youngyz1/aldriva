/**
 * lib/ai/__tests__/organizer-ai-chat-18b.test.cjs
 *
 * Commit 18b: Full-screen Organizer AI Chat:
 * - getSuggestionChips table per business type (EN/FR), rental never gets menu chips,
 *   unknown type gets only generic chips
 * - send vs prefill chip modes & handler wiring
 * - Stop and late-proposal pure resolver (resolveChatResultOnStop)
 * - Greeting with and without a name (EN/FR)
 * - CHAT_UI EN/FR key parity, no mic/paperclip in DOM, /ai route wiring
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

const {
  getSuggestionChips,
  resolveChipLocale,
} = require(path.join(ROOT, "lib/ai/suggestion-chips.ts"));

const {
  CHAT_UI,
  extractFirstName,
  formatGreeting,
  resolveChatResultOnStop,
} = require(path.join(ROOT, "lib/ai/chat-ui-helpers.ts"));

const chatSource = fs.readFileSync(
  path.join(ROOT, "components/dashboard/ai/OrganizerAiChat.tsx"),
  "utf8"
);

const aiPageSource = fs.readFileSync(
  path.join(ROOT, "app/dashboard/org/[id]/ai/page.tsx"),
  "utf8"
);

test("18b: getSuggestionChips returns rental-only chips in EN/FR and never menu chips", () => {
  const enRental = getSuggestionChips({ hasRentals: true, hasWebsite: true }, "en");
  assert.deepEqual(
    enRental.map((c) => [c.id, c.mode]),
    [
      ["fleet-summary", "send"],
      ["upcoming-bookings", "send"],
      ["add-note", "prefill"],
      ["update-hours", "prefill"],
    ]
  );
  for (const chip of enRental) {
    assert.ok(!/menu|sold out/i.test(chip.label));
    assert.ok(!/menu|sold out/i.test(chip.prompt));
  }

  const frRental = getSuggestionChips({ hasRentals: true, hasMenu: true }, "fr");
  assert.deepEqual(
    frRental.map((c) => c.id),
    ["fleet-summary", "upcoming-bookings", "add-note"]
  );
  assert.equal(frRental[0].label, "État de la flotte");
  assert.equal(frRental[1].label, "Réservations à venir");
});

test("18b: getSuggestionChips returns restaurant, store, service, and unknown chips accurately", () => {
  const restaurant = getSuggestionChips(
    { hasMenu: true, hasProducts: true, hasWebsite: true },
    "en"
  );
  assert.deepEqual(
    restaurant.map((c) => [c.id, c.mode]),
    [
      ["recent-orders", "send"],
      ["check-menu", "send"],
      ["mark-sold-out", "prefill"],
      ["change-price", "prefill"],
      ["create-promo", "prefill"],
      ["update-hours", "prefill"],
    ]
  );

  const restaurantNoPromo = getSuggestionChips({ hasMenu: true }, "fr");
  assert.deepEqual(
    restaurantNoPromo.map((c) => c.id),
    ["recent-orders", "check-menu", "mark-sold-out", "change-price"]
  );

  const store = getSuggestionChips({ hasProducts: true }, "en");
  assert.deepEqual(
    store.map((c) => [c.id, c.mode]),
    [
      ["recent-orders", "send"],
      ["create-promo", "prefill"],
      ["add-note", "prefill"],
    ]
  );

  const services = getSuggestionChips({ hasServices: true }, "fr");
  assert.deepEqual(
    services.map((c) => [c.id, c.mode]),
    [
      ["service-bookings", "send"],
      ["add-note", "prefill"],
    ]
  );

  const unknown = getSuggestionChips(null, "en");
  assert.deepEqual(
    unknown.map((c) => [c.id, c.mode]),
    [
      ["business-summary", "send"],
      ["add-note", "prefill"],
    ]
  );
  assert.equal(resolveChipLocale("fr-CA"), "fr");
  assert.equal(resolveChipLocale("en-US"), "en");
});

test("18b: OrganizerAiChat handles send vs prefill chip behavior", () => {
  assert.match(chatSource, /if \(chip\.mode === "send"\)\s*\{\s*handleSubmit\(chip\.prompt\);/);
  assert.match(chatSource, /setInput\(chip\.prompt\);\s*inputRef\.current\?\.focus\(\);/);
});

test("18b: resolveChatResultOnStop ignores stale text, keeps late proposals, and preserves conversationId", () => {
  const normal = resolveChatResultOnStop({
    isStaleRequest: false,
    res: { ok: true, text: "Done", conversationId: "conv-1", proposal: { proposalId: "p1" } },
  });
  assert.equal(normal.ignoreReply, false);
  assert.equal(normal.lateProposalOnly, false);
  assert.equal(normal.conversationIdToKeep, "conv-1");
  assert.deepEqual(normal.proposal, { proposalId: "p1" });

  const staleTextOnly = resolveChatResultOnStop({
    isStaleRequest: true,
    res: { ok: true, text: "Late answer", conversationId: "conv-2" },
  });
  assert.equal(staleTextOnly.ignoreReply, true);
  assert.equal(staleTextOnly.conversationIdToKeep, "conv-2");

  const staleWithProposal = resolveChatResultOnStop({
    isStaleRequest: true,
    res: {
      ok: true,
      text: "Late answer",
      conversationId: "conv-3",
      proposal: { proposalId: "p2" },
    },
  });
  assert.equal(staleWithProposal.ignoreReply, false);
  assert.equal(staleWithProposal.lateProposalOnly, true);
  assert.equal(staleWithProposal.conversationIdToKeep, "conv-3");
  assert.deepEqual(staleWithProposal.proposal, { proposalId: "p2" });

  const staleWithAdditional = resolveChatResultOnStop({
    isStaleRequest: true,
    res: {
      ok: true,
      text: "Late list",
      conversationId: "conv-4",
      additionalProposals: [{ proposalId: "p3" }, { proposalId: "p4" }],
    },
  });
  assert.equal(staleWithAdditional.ignoreReply, false);
  assert.equal(staleWithAdditional.lateProposalOnly, true);
  assert.equal(staleWithAdditional.conversationIdToKeep, "conv-4");
  assert.equal(staleWithAdditional.additionalProposals.length, 2);
});

test("18b: formatGreeting formats EN/FR greetings with and without first name", () => {
  assert.equal(formatGreeting("Alex Rivera", "en"), "Hi Alex, what shall we do today?");
  assert.equal(formatGreeting(null, "en"), "Hi, what shall we do today?");
  assert.equal(formatGreeting("User", "en"), "Hi, what shall we do today?");
  assert.equal(formatGreeting("   ", "en"), "Hi, what shall we do today?");
  assert.equal(formatGreeting("Camille", "fr"), "Bonjour Camille, que faisons-nous aujourd’hui ?");
  assert.equal(formatGreeting(undefined, "fr"), "Bonjour, que faisons-nous aujourd’hui ?");
  assert.equal(extractFirstName("  Marie Claire "), "Marie");
});

test("18b: CHAT_UI EN/FR parity, no mic/paperclip in DOM, and /ai route wiring", () => {
  assert.deepEqual(Object.keys(CHAT_UI.en).sort(), Object.keys(CHAT_UI.fr).sort());
  assert.ok(!/IconMicrophone|IconPaperclip|type="file"/.test(chatSource));
  assert.match(chatSource, /href=\{`\/dashboard\/org\/\$\{orgId\}`\}/);
  assert.match(chatSource, /href=\{`\/dashboard\/org\/\$\{orgId\}\/ai\/settings`\}/);
  assert.match(aiPageSource, /getLocale\(\)/);
  assert.ok(!aiPageSource.includes("OrganizerAiTabs"));
  assert.match(aiPageSource, /<OrganizerAiChat/);
});
