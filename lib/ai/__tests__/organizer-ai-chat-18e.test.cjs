/**
 * lib/ai/__tests__/organizer-ai-chat-18e.test.cjs
 *
 * Commit 18e: Single scroll area, ChatGPT/Claude-style layout, and voice input:
 * - mapSpeechLocale
 * - getSpeechRecognitionCtor (standard, webkit, none)
 * - mergeTranscript (empty, existing text, interim -> final, no duplication)
 * - mapSpeechError EN/FR key parity
 * - Source assertions for layout, scroll container, sentinel, and voice isolation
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
  getSpeechRecognitionCtor,
  mapSpeechLocale,
  mergeTranscript,
  mapSpeechError,
  SPEECH_ERROR_MESSAGES,
} = require(path.join(ROOT, "lib/ai/speech-input.ts"));

const chatSource = fs.readFileSync(
  path.join(ROOT, "components/dashboard/ai/OrganizerAiChat.tsx"),
  "utf8"
);
const voiceBtnSource = fs.readFileSync(
  path.join(ROOT, "components/dashboard/ai/VoiceInputButton.tsx"),
  "utf8"
);
const voiceHookSource = fs.readFileSync(
  path.join(ROOT, "lib/ai/use-speech-input.ts"),
  "utf8"
);
const speechInputSource = fs.readFileSync(
  path.join(ROOT, "lib/ai/speech-input.ts"),
  "utf8"
);

test("18e: mapSpeechLocale maps fr to fr-FR and everything else to en-US", () => {
  assert.equal(mapSpeechLocale("fr"), "fr-FR");
  assert.equal(mapSpeechLocale("fr-FR"), "fr-FR");
  assert.equal(mapSpeechLocale("FR-CA"), "fr-FR");
  assert.equal(mapSpeechLocale("en"), "en-US");
  assert.equal(mapSpeechLocale("en-GB"), "en-US");
  assert.equal(mapSpeechLocale(null), "en-US");
  assert.equal(mapSpeechLocale(undefined), "en-US");
});

test("18e: getSpeechRecognitionCtor supports standard, webkit, and unsupported windows", () => {
  class StandardSpeech {}
  class WebkitSpeech {}

  assert.equal(
    getSpeechRecognitionCtor({ SpeechRecognition: StandardSpeech }),
    StandardSpeech
  );
  assert.equal(
    getSpeechRecognitionCtor({ webkitSpeechRecognition: WebkitSpeech }),
    WebkitSpeech
  );
  assert.equal(
    getSpeechRecognitionCtor({
      SpeechRecognition: StandardSpeech,
      webkitSpeechRecognition: WebkitSpeech,
    }),
    StandardSpeech
  );
  assert.equal(getSpeechRecognitionCtor({}), null);
  assert.equal(getSpeechRecognitionCtor(null), null);
  assert.equal(getSpeechRecognitionCtor(undefined), null);
});

test("18e: mergeTranscript handles empty, existing text, interim then final without duplication", () => {
  assert.equal(mergeTranscript("", "", ""), "");
  assert.equal(mergeTranscript("", "", "hello"), "hello");
  assert.equal(mergeTranscript("", "hello", ""), "hello");
  assert.equal(mergeTranscript("", "hello", "world"), "hello world");
  assert.equal(mergeTranscript("Check orders", "", "now"), "Check orders now");
  assert.equal(mergeTranscript("Check orders ", "and menu", ""), "Check orders and menu");
  assert.equal(
    mergeTranscript("Check orders", "and menu", "prices"),
    "Check orders and menu prices"
  );
});

test("18e: mapSpeechError and SPEECH_ERROR_MESSAGES have EN/FR parity", () => {
  const expectedCodes = [
    "not-allowed",
    "service-not-allowed",
    "no-speech",
    "audio-capture",
    "network",
    "aborted",
    "other",
  ];
  assert.deepEqual(Object.keys(SPEECH_ERROR_MESSAGES).sort(), expectedCodes.sort());

  for (const code of expectedCodes) {
    const enMsg = mapSpeechError(code, "en");
    const frMsg = mapSpeechError(code, "fr");
    assert.ok(enMsg.length > 0, `EN message missing for ${code}`);
    assert.ok(frMsg.length > 0, `FR message missing for ${code}`);
    assert.notEqual(enMsg, frMsg, `EN and FR messages should differ for ${code}`);
  }
  assert.equal(mapSpeechError("unknown-error-code", "en"), SPEECH_ERROR_MESSAGES.other.en);
  assert.equal(mapSpeechError("unknown-error-code", "fr"), SPEECH_ERROR_MESSAGES.other.fr);
});

test("18e: voice isolation and never auto-submitting", () => {
  assert.match(voiceBtnSource, /IconMicrophone/);
  assert.match(voiceBtnSource, /Microphone/);
  assert.ok(!/IconMicrophone|Microphone/.test(chatSource));

  assert.ok(!speechInputSource.includes("handleSubmit"));
  assert.ok(!voiceHookSource.includes("handleSubmit"));
  assert.ok(!voiceBtnSource.includes("handleSubmit"));
});

test("18e: single scroll container with overscroll-contain, no sentinel in space-y, centered max-w-3xl column, cardless root", () => {
  const rootMatch = chatSource.match(/return \(\s*<div[^>]*className="([^"]+)">/);
  assert.ok(rootMatch, "chat root div must exist");
  assert.ok(!/\bborder\b|\bborder-/.test(rootMatch[1]));
  assert.ok(!/\brounded\b|\brounded-/.test(rootMatch[1]));

  assert.match(chatSource, /overflow-y-auto overscroll-contain/);
  assert.ok(!chatSource.includes("messagesEndRef"));
  assert.match(chatSource, /\bmx-auto\b[\s\S]*\bmax-w-3xl\b/);
  assert.match(chatSource, /rounded-3xl border border-border bg-card/);
});
