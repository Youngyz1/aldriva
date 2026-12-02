const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadRoute(relPath, mocks) {
  const routeFile = path.join(ROOT, relPath);
  const source = fs.readFileSync(routeFile, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: routeFile,
  });

  const mod = new Module(routeFile);
  mod.filename = routeFile;
  mod.paths = Module._nodeModulePaths(path.dirname(routeFile));
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "server-only") {
      return origLoad.call(this, SERVER_ONLY_STUB, parent, isMain);
    }
    if (Object.prototype.hasOwnProperty.call(mocks, request)) {
      return mocks[request];
    }
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    mod._compile(transpiled.outputText, routeFile);
  } finally {
    Module._load = origLoad;
  }
  return mod.exports;
}

function makeNextMocks() {
  return {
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
            },
            async json() {
              return body;
            },
          };
        },
      },
    },
  };
}

async function captureWarnLogs(fn) {
  const logs = [];
  const origWarn = console.warn;
  console.warn = (...args) => {
    logs.push(args.map((a) => String(a)).join(" "));
  };
  try {
    const result = await fn();
    return { result, logs };
  } finally {
    console.warn = origWarn;
  }
}

test("status route logs fixed diagnostic reason codes without secrets", async () => {
  const prevKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  try {
    const { GET: getMissing } = loadRoute("app/api/visitor-assistant/status/route.ts", {
      ...makeNextMocks(),
      "@/lib/visitor-assistant/kill-switch": {
        async isVisitorAssistantEnabled() {
          return true;
        },
      },
    });
    const missingRes = await captureWarnLogs(() => getMissing());
    assert.ok(missingRes.logs.some((l) => l.includes("reason=turnstile_site_key_missing")));

    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
    const { GET: getOff } = loadRoute("app/api/visitor-assistant/status/route.ts", {
      ...makeNextMocks(),
      "@/lib/visitor-assistant/kill-switch": {
        async isVisitorAssistantEnabled() {
          return false;
        },
      },
    });
    const offRes = await captureWarnLogs(() => getOff());
    assert.ok(offRes.logs.some((l) => l.includes("reason=kill_switch_off")));

    const { GET: getErr } = loadRoute("app/api/visitor-assistant/status/route.ts", {
      ...makeNextMocks(),
      "@/lib/visitor-assistant/kill-switch": {
        async isVisitorAssistantEnabled() {
          throw new Error("db error");
        },
      },
    });
    const errRes = await captureWarnLogs(() => getErr());
    assert.ok(errRes.logs.some((l) => l.includes("reason=kill_switch_error")));
  } finally {
    if (prevKey !== undefined) process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = prevKey;
    else delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  }
});

test("chat route logs fixed reason codes on blocked branches and never logs message, token, cookie, or IP", async () => {
  const sensitiveMsg = "SECRET_USER_MESSAGE_XYZ";
  const sensitiveToken = "TURNSTILE_TOKEN_SECRET_999";
  const sensitiveCookie = "aldriva_visitor_session=COOKIE_SECRET_888";
  const sensitiveIp = "203.0.113.77";

  function makeReq(overrides = {}) {
    const headers = new Map(
      Object.entries({
        origin: "https://aldriva.com",
        "content-type": "application/json",
        cookie: sensitiveCookie,
        "x-real-ip": sensitiveIp,
        ...(overrides.headers ?? {}),
      })
    );
    const bodyStr = JSON.stringify({
      message: sensitiveMsg,
      locale: "en",
      turnstileToken: sensitiveToken,
    });
    return {
      headers: {
        get(k) {
          for (const [hk, hv] of headers.entries()) {
            if (hk.toLowerCase() === k.toLowerCase()) return hv;
          }
          return null;
        },
      },
      async text() {
        return overrides.rawBody ?? bodyStr;
      },
    };
  }

  function runChatWith(state) {
    const { POST } = loadRoute("app/api/visitor-assistant/chat/route.ts", {
      ...makeNextMocks(),
      "@/lib/rate-limit": { clientIp: () => state.ip ?? sensitiveIp },
      "@/lib/site-url": { getSiteUrl: () => "https://aldriva.com" },
      "@/lib/visitor-assistant/kill-switch": {
        async isVisitorAssistantEnabled() {
          return state.enabled ?? true;
        },
      },
      "@/lib/visitor-assistant/limits": {
        async checkVisitorIpRateLimits() {
          return state.ipLimit ?? { allowed: true };
        },
        async consumeVisitorSessionTurn() {
          return state.sessionTurn ?? { allowed: true, remaining: 29 };
        },
      },
      "@/lib/visitor-assistant/session": {
        VISITOR_SESSION_COOKIE_NAME: "aldriva_visitor_session",
        getValidatedVisitorSessionSecret() {
          return state.secretCheck ?? { ok: true, secret: "x".repeat(40) };
        },
        verifyVisitorSessionCookie() {
          return state.sessionCheck ?? { valid: false, reason: "missing" };
        },
        mintVisitorSessionCookie() {
          return {
            sessionHash: "a".repeat(64),
            cookieValue: "minted",
            cookieOptions: {},
          };
        },
      },
      "@/lib/visitor-assistant/turnstile": {
        async verifyTurnstileToken() {
          return state.turnstile ?? { ok: true };
        },
      },
      "@/lib/visitor-assistant/engine": {
        async runVisitorAssistantTurn() {
          return (
            state.engine ?? {
              ok: false,
              code: "provider_unavailable",
              error: "Service temporarily unavailable.",
              diagnosticReason: "model_error",
            }
          );
        },
      },
    });
    return captureWarnLogs(() => POST(makeReq(state.reqOverrides)));
  }

  const cases = [
    { name: "kill_switch_off", state: { enabled: false }, status: 503, code: "kill_switch_off" },
    {
      name: "origin_denied",
      state: { reqOverrides: { headers: { origin: "https://evil.example" } } },
      status: 403,
      code: "origin_denied",
    },
    {
      name: "ip_unknown",
      state: { ipLimit: { allowed: false, reason: "missing_client_ip", retryAfter: 60 } },
      status: 429,
      code: "ip_unknown",
    },
    {
      name: "ip_limit_unavailable",
      state: { ipLimit: { allowed: false, reason: "unavailable", retryAfter: 60 } },
      status: 503,
      code: "ip_limit_unavailable",
    },
    {
      name: "session_secret_invalid",
      state: { secretCheck: { ok: false, reason: "missing_secret" } },
      status: 503,
      code: "session_secret_invalid",
    },
    {
      name: "turnstile_not_configured",
      state: { turnstile: { ok: false, reason: "missing_configuration" } },
      status: 503,
      code: "turnstile_not_configured",
    },
    {
      name: "turnstile_failed",
      state: { turnstile: { ok: false, reason: "verification_failed" } },
      status: 403,
      code: "turnstile_failed",
    },
    {
      name: "session_rpc_failed",
      state: { sessionTurn: { allowed: false, reason: "unavailable" } },
      status: 503,
      code: "session_rpc_failed",
    },
    {
      name: "provider_not_configured",
      state: {
        engine: {
          ok: false,
          code: "provider_unavailable",
          error: "Service temporarily unavailable.",
          diagnosticReason: "provider_not_configured",
        },
      },
      status: 503,
      code: "provider_not_configured",
    },
    {
      name: "daily_cap_reached",
      state: {
        engine: {
          ok: false,
          code: "quota_exhausted",
          error: "Daily limit reached.",
          diagnosticReason: "daily_cap_reached",
        },
      },
      status: 429,
      code: "daily_cap_reached",
    },
    {
      name: "model_timeout",
      state: {
        engine: {
          ok: false,
          code: "provider_unavailable",
          error: "Service temporarily unavailable.",
          diagnosticReason: "model_timeout",
        },
      },
      status: 503,
      code: "model_timeout",
    },
  ];

  for (const c of cases) {
    const { result, logs } = await runChatWith(c.state);
    assert.equal(result.status, c.status, `${c.name} status`);
    assert.equal(logs.length, 1, `${c.name} should emit exactly 1 log line`);
    assert.ok(logs[0].includes(`status=${c.status}`), `${c.name} log includes status`);
    assert.ok(logs[0].includes(`reason=${c.code}`), `${c.name} log includes reason`);
    assert.equal(logs[0].includes(sensitiveMsg), false);
    assert.equal(logs[0].includes(sensitiveToken), false);
    assert.equal(logs[0].includes(sensitiveCookie), false);
    assert.equal(logs[0].includes(sensitiveIp), false);
  }
});
