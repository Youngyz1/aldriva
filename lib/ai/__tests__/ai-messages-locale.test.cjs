/**
 * lib/ai/__tests__/ai-messages-locale.test.cjs
 *
 * Commit 14a: catalog exact-text/en-fr parity (lib/ai/messages.ts) and the
 * locale resolver's fallback chain (lib/ai/locale.ts) -- profiles.locale ->
 * NEXT_LOCALE cookie -> Accept-Language -> 'en', each source independently
 * try/catch'd so a failure or invalid value falls through to the next
 * source rather than breaking the caller.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../..");

require.extensions[".ts"] = function compileTs(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

// ── Mutable mock state ──────────────────────────────────────────────────────
const state = {
  profileRow: null, // { locale: 'fr' } or null (no row / no preference)
  profileThrows: false,
  cookieValue: null,
  cookiesThrows: false,
  acceptLanguage: null,
  headersThrows: false,
};

class FakeProfilesQuery {
  select() { return this; }
  eq() { return this; }
  async maybeSingle() {
    if (state.profileThrows) throw new Error("db unavailable");
    return { data: state.profileRow, error: null };
  }
}

const stubs = {
  "next/headers": {
    cookies: async () => {
      if (state.cookiesThrows) throw new Error("cookies() unavailable outside request scope");
      return { get: (name) => (name === "NEXT_LOCALE" && state.cookieValue ? { value: state.cookieValue } : undefined) };
    },
    headers: async () => {
      if (state.headersThrows) throw new Error("headers() unavailable outside request scope");
      return { get: (name) => (name === "accept-language" ? state.acceptLanguage : null) };
    },
  },
  "@/lib/supabase-admin": {
    createSupabaseAdmin: () => ({ from: () => new FakeProfilesQuery() }),
  },
};

const originalLoad = Module._load;
Module._load = function mockedLoad(request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return originalLoad.call(this, request, parent, isMain);
};

const { t } = require("@/lib/ai/messages");
const { resolveAiLocale } = require("@/lib/ai/locale");

function resetState() {
  state.profileRow = null;
  state.profileThrows = false;
  state.cookieValue = null;
  state.cookiesThrows = false;
  state.acceptLanguage = null;
  state.headersThrows = false;
}

// ── Catalog exact text (byte-for-byte, per the task's own spec'd strings) ──

test("ai_disabled: en/fr exact text", () => {
  assert.equal(t("ai_disabled", "en"), "The assistant is temporarily unavailable. Please try again later.");
  assert.equal(t("ai_disabled", "fr"), "L'assistant est temporairement indisponible. Veuillez réessayer plus tard.");
});

test("ai_writes_paused: en/fr exact text", () => {
  assert.equal(t("ai_writes_paused", "en"), "Changes through the assistant are paused right now. Nothing was changed.");
  assert.equal(
    t("ai_writes_paused", "fr"),
    "Les modifications via l'assistant sont suspendues pour le moment. Aucune modification n'a été effectuée."
  );
});

test("ai_rate_limited: en/fr exact text", () => {
  assert.equal(t("ai_rate_limited", "en"), "You've reached the usage limit. Please try again later.");
  assert.equal(t("ai_rate_limited", "fr"), "Vous avez atteint la limite d'utilisation. Veuillez réessayer plus tard.");
});

test("t() falls back to English for an unrecognized locale value", () => {
  resetState();
  // @ts-expect-error -- deliberately passing an invalid locale to prove the fallback
  assert.equal(t("ai_disabled", "de"), t("ai_disabled", "en"));
});

// ── Locale resolver fallback chain ──────────────────────────────────────────

test("resolveAiLocale: profiles.locale wins when valid", async () => {
  resetState();
  state.profileRow = { locale: "fr" };
  state.cookieValue = "en";
  assert.equal(await resolveAiLocale("user-1"), "fr");
});

test("resolveAiLocale: falls through to cookie when profile has no preference", async () => {
  resetState();
  state.profileRow = { locale: null };
  state.cookieValue = "fr";
  assert.equal(await resolveAiLocale("user-1"), "fr");
});

test("resolveAiLocale: falls through to cookie when the DB read throws", async () => {
  resetState();
  state.profileThrows = true;
  state.cookieValue = "fr";
  assert.equal(await resolveAiLocale("user-1"), "fr");
});

test("resolveAiLocale: falls through to Accept-Language when profile and cookie are both absent/invalid", async () => {
  resetState();
  state.profileRow = { locale: "xx" }; // invalid stored value
  state.cookieValue = "xx"; // invalid cookie value
  state.acceptLanguage = "fr-FR,fr;q=0.9";
  assert.equal(await resolveAiLocale("user-1"), "fr");
});

test("resolveAiLocale: falls through to Accept-Language when cookies() itself throws", async () => {
  resetState();
  state.cookiesThrows = true;
  state.acceptLanguage = "fr;q=0.9";
  assert.equal(await resolveAiLocale("user-1"), "fr");
});

test("resolveAiLocale: falls through to 'en' when headers() throws too (never breaks the caller)", async () => {
  resetState();
  state.cookiesThrows = true;
  state.headersThrows = true;
  assert.equal(await resolveAiLocale("user-1"), "en");
});

test("resolveAiLocale: defaults to 'en' when every source is absent", async () => {
  resetState();
  assert.equal(await resolveAiLocale("user-1"), "en");
});
