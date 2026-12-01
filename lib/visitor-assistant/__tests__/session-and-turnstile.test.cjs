const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadTsModule(relPath, extraMocks = {}) {
  const targetFile = path.join(ROOT, relPath);
  const origExt = require.extensions[".ts"];
  const origResolve = Module._resolveFilename;
  const origLoad = Module._load;

  require.extensions[".ts"] = function compileTs(mod, filename) {
    const source = fs.readFileSync(filename, "utf8");
    const output = ts.transpileModule(source, {
      compilerOptions: {
        esModuleInterop: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
      fileName: filename,
    }).outputText;
    mod._compile(output, filename);
  };

  Module._resolveFilename = function (request, parent, isMain, options) {
    if (request === "server-only") return SERVER_ONLY_STUB;
    if (request.startsWith("@/")) {
      return origResolve.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
    }
    return origResolve.call(this, request, parent, isMain, options);
  };

  Module._load = function (request, parent, isMain) {
    const resolved = Module._resolveFilename(request, parent, isMain);
    if (extraMocks[resolved]) return extraMocks[resolved];
    return origLoad.call(this, request, parent, isMain);
  };

  delete require.cache[targetFile];
  try {
    return require(targetFile);
  } finally {
    require.extensions[".ts"] = origExt;
    Module._resolveFilename = origResolve;
    Module._load = origLoad;
  }
}

test("session secret rejects missing/weak values and verifies signature + expiry before DB", () => {
  const prevSecret = process.env.VISITOR_SESSION_SECRET;
  const prevEnv = process.env.NODE_ENV;
  try {
    const sessionMod = loadTsModule("lib/visitor-assistant/session.ts");

    for (const bad of ["", "short", "a".repeat(40), "my-super-long-secret-value-for-testing-123"]) {
      process.env.VISITOR_SESSION_SECRET = bad;
      assert.equal(sessionMod.getValidatedVisitorSessionSecret().ok, false);
      assert.equal(sessionMod.mintVisitorSessionCookie(), null);
    }

    process.env.VISITOR_SESSION_SECRET = "K9#mP2$vL7@qR4!xW8&nZ3^bT6*cF5_jH";
    process.env.NODE_ENV = "production";
    assert.equal(sessionMod.getValidatedVisitorSessionSecret().ok, true);

    const now = 1_700_000_000_000;
    const minted = sessionMod.mintVisitorSessionCookie(now);
    assert.ok(minted);
    assert.equal(minted.cookieOptions.httpOnly, true);
    assert.equal(minted.cookieOptions.secure, true);
    assert.equal(minted.cookieOptions.sameSite, "lax");
    assert.equal(minted.cookieOptions.maxAge, 1800);

    const cookieHeader = `${sessionMod.VISITOR_SESSION_COOKIE_NAME}=${minted.cookieValue}`;
    const validRes = sessionMod.verifyVisitorSessionCookie(cookieHeader, now + 1000);
    assert.equal(validRes.valid, true);
    assert.equal(validRes.sessionHash, minted.sessionHash);

    // Expired
    const expiredRes = sessionMod.verifyVisitorSessionCookie(cookieHeader, now + 1800 * 1000 + 1);
    assert.deepEqual(expiredRes, { valid: false, reason: "expired" });

    // Tampered payload
    const [payload, sig] = minted.cookieValue.split(".");
    const tamperedCookie = `${sessionMod.VISITOR_SESSION_COOKIE_NAME}=${payload}x.${sig}`;
    assert.deepEqual(sessionMod.verifyVisitorSessionCookie(tamperedCookie, now + 1000), {
      valid: false,
      reason: "bad_signature",
    });
  } finally {
    process.env.VISITOR_SESSION_SECRET = prevSecret;
    process.env.NODE_ENV = prevEnv;
  }
});

test("verifyTurnstileToken enforces config, success, action, and allowed hostname", async () => {
  const prevSite = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const prevSecret = process.env.TURNSTILE_SECRET_KEY;
  const prevUrl = process.env.NEXT_PUBLIC_SITE_URL;
  try {
    const turnstileMod = loadTsModule("lib/visitor-assistant/turnstile.ts");
    process.env.NEXT_PUBLIC_SITE_URL = "https://aldriva.com";

    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    delete process.env.TURNSTILE_SECRET_KEY;
    assert.deepEqual(await turnstileMod.verifyTurnstileToken("tok", "1.2.3.4"), {
      ok: false,
      reason: "missing_configuration",
    });

    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site-key";
    process.env.TURNSTILE_SECRET_KEY = "secret-key";

    const badAction = await turnstileMod.verifyTurnstileToken("tok", "1.2.3.4", async () => ({
      ok: true,
      json: async () => ({ success: true, action: "other_action", hostname: "aldriva.com" }),
    }));
    assert.deepEqual(badAction, { ok: false, reason: "action_mismatch" });

    const badHost = await turnstileMod.verifyTurnstileToken("tok", "1.2.3.4", async () => ({
      ok: true,
      json: async () => ({
        success: true,
        action: "visitor_assistant_chat",
        hostname: "evil.example.com",
      }),
    }));
    assert.deepEqual(badHost, { ok: false, reason: "hostname_mismatch" });

    const okRes = await turnstileMod.verifyTurnstileToken("tok", "1.2.3.4", async () => ({
      ok: true,
      json: async () => ({
        success: true,
        action: "visitor_assistant_chat",
        hostname: "aldriva.com",
      }),
    }));
    assert.deepEqual(okRes, { ok: true });
  } finally {
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = prevSite;
    process.env.TURNSTILE_SECRET_KEY = prevSecret;
    process.env.NEXT_PUBLIC_SITE_URL = prevUrl;
  }
});

test("createVisitorGeminiProvider never falls back to organizer/admin keys or models", () => {
  const prevOrgKey = process.env.GEMINI_API_KEY;
  const prevOrgModel = process.env.GEMINI_MODEL;
  const prevVisKey = process.env.VISITOR_GEMINI_API_KEY;
  const prevVisModel = process.env.VISITOR_GEMINI_MODEL;

  try {
    process.env.GEMINI_API_KEY = "organizer-key-must-never-be-used";
    process.env.GEMINI_MODEL = "gemini-3.6-flash";
    delete process.env.VISITOR_GEMINI_API_KEY;
    delete process.env.VISITOR_GEMINI_MODEL;

    const providerMod = loadTsModule("lib/visitor-assistant/provider.ts");
    assert.equal(providerMod.createVisitorGeminiProvider(), null);

    process.env.VISITOR_GEMINI_API_KEY = "visitor-only-key";
    assert.equal(providerMod.createVisitorGeminiProvider(), null);

    process.env.VISITOR_GEMINI_MODEL = "visitor-configured-model";
    const resolved = providerMod.createVisitorGeminiProvider();
    assert.ok(resolved);
    assert.equal(resolved.model, "visitor-configured-model");
    assert.equal(resolved.provider.id, "gemini");
  } finally {
    process.env.GEMINI_API_KEY = prevOrgKey;
    process.env.GEMINI_MODEL = prevOrgModel;
    process.env.VISITOR_GEMINI_API_KEY = prevVisKey;
    process.env.VISITOR_GEMINI_MODEL = prevVisModel;
  }
});
