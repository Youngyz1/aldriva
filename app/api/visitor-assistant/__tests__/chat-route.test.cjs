const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadChatRoute(state) {
  const routeFile = path.join(ROOT, "app", "api", "visitor-assistant", "chat", "route.ts");
  const calls = {
    consumeSession: 0,
    verifyTurnstile: 0,
    runTurn: 0,
  };

  const mocks = {
    "next/server": {
      NextResponse: {
        json(body, init = {}) {
          const headers = new Map(Object.entries(init.headers ?? {}));
          const cookies = new Map();
          return {
            status: init.status ?? 200,
            headers: { get: (k) => headers.get(k) ?? null },
            cookies: {
              set(name, value, opts) {
                cookies.set(name, { value, opts });
              },
              get(name) {
                return cookies.get(name) ?? null;
              },
            },
            async json() {
              return body;
            },
          };
        },
      },
    },
    [path.join(ROOT, "lib", "site-url.ts")]: {
      getSiteUrl: () => "https://aldriva.com",
    },
    [path.join(ROOT, "lib", "rate-limit.ts")]: {
      clientIp: () => state.ip ?? "203.0.113.10",
    },
    [path.join(ROOT, "lib", "visitor-assistant", "kill-switch.ts")]: {
      isVisitorAssistantEnabled: async () => Boolean(state.enabled),
    },
    [path.join(ROOT, "lib", "visitor-assistant", "limits.ts")]: {
      VISITOR_SESSION_TTL_SECONDS: 1800,
      checkVisitorIpRateLimits: async () => state.ipLimit ?? { allowed: true },
      consumeVisitorSessionTurn: async () => {
        calls.consumeSession += 1;
        return state.sessionTurn ?? { allowed: true, remaining: 29 };
      },
    },
    [path.join(ROOT, "lib", "visitor-assistant", "turnstile.ts")]: {
      verifyTurnstileToken: async () => {
        calls.verifyTurnstile += 1;
        return state.turnstile ?? { ok: true };
      },
    },
    [path.join(ROOT, "lib", "visitor-assistant", "engine.ts")]: {
      runVisitorAssistantTurn: async () => {
        calls.runTurn += 1;
        return state.turnResult ?? { ok: true, reply: "Hello from guides.", locale: "en", modelCallsUsed: 1 };
      },
    },
  };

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
    if (request === "next/server") return mocks["next/server"];
    const resolved = Module._resolveFilename(request, parent, isMain);
    if (mocks[resolved]) return mocks[resolved];
    return origLoad.call(this, request, parent, isMain);
  };

  delete require.cache[routeFile];
  delete require.cache[path.join(ROOT, "lib", "visitor-assistant", "session.ts")];
  try {
    return { mod: require(routeFile), calls, sessionMod: require(path.join(ROOT, "lib", "visitor-assistant", "session.ts")) };
  } finally {
    require.extensions[".ts"] = origExt;
    Module._resolveFilename = origResolve;
    Module._load = origLoad;
  }
}

function makeReq(body, overrides = {}) {
  const headers = new Map(
    Object.entries({
      origin: "https://aldriva.com",
      "content-type": "application/json",
      ...overrides.headers,
    })
  );
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return {
    headers: { get: (k) => headers.get(k.toLowerCase()) ?? null },
    async text() {
      return raw;
    },
  };
}

test("POST /api/visitor-assistant/chat enforces kill switch, origin, body limits, session, and Turnstile", async () => {
  const prevSecret = process.env.VISITOR_SESSION_SECRET;
  try {
    process.env.VISITOR_SESSION_SECRET = "K9#mP2$vL7@qR4!xW8&nZ3^bT6*cF5_jH";

    // 1. Kill switch OFF -> 503 before Turnstile/session/model
    const off = loadChatRoute({ enabled: false });
    const resOff = await off.mod.POST(makeReq({ message: "hi", turnstileToken: "t" }));
    assert.equal(resOff.status, 503);
    assert.equal(off.calls.verifyTurnstile, 0);
    assert.equal(off.calls.consumeSession, 0);

    // 2. Disallowed origin -> 403
    const badOrigin = loadChatRoute({ enabled: true });
    const resOrigin = await badOrigin.mod.POST(
      makeReq({ message: "hi" }, { headers: { origin: "https://evil.com" } })
    );
    assert.equal(resOrigin.status, 403);

    // 3. Unknown body field -> 400
    const badBody = loadChatRoute({ enabled: true });
    const resUnknownField = await badBody.mod.POST(makeReq({ message: "hi", user_id: "x" }));
    assert.equal(resUnknownField.status, 400);

    // 4. Tampered/expired cookie without Turnstile -> 403 and NEVER calls consumeVisitorSessionTurn
    const expired = loadChatRoute({ enabled: true });
    const minted = expired.sessionMod.mintVisitorSessionCookie(Date.now() - 2_000_000);
    const resExpired = await expired.mod.POST(
      makeReq(
        { message: "hi" },
        { headers: { cookie: `${expired.sessionMod.VISITOR_SESSION_COOKIE_NAME}=${minted.cookieValue}` } }
      )
    );
    assert.equal(resExpired.status, 403);
    assert.equal(expired.calls.consumeSession, 0);

    // 5. Turnstile fails -> 403 and no session cookie minted
    const failTurnstile = loadChatRoute({
      enabled: true,
      turnstile: { ok: false, reason: "verification_failed" },
    });
    const resFailTs = await failTurnstile.mod.POST(makeReq({ message: "hi", turnstileToken: "bad" }));
    assert.equal(resFailTs.status, 403);
    assert.equal(failTurnstile.calls.consumeSession, 0);

    // 6. Valid Turnstile -> mints HttpOnly cookie and runs turn
    const okRoute = loadChatRoute({ enabled: true });
    const resOk = await okRoute.mod.POST(makeReq({ message: "Hello", locale: "en", turnstileToken: "good" }));
    assert.equal(resOk.status, 200);
    assert.equal(resOk.headers.get("Cache-Control"), "no-store");
    assert.ok(resOk.cookies.get(okRoute.sessionMod.VISITOR_SESSION_COOKIE_NAME));
    assert.equal(okRoute.calls.verifyTurnstile, 1);
    assert.equal(okRoute.calls.consumeSession, 1);
    assert.equal(okRoute.calls.runTurn, 1);
  } finally {
    process.env.VISITOR_SESSION_SECRET = prevSecret;
  }
});
