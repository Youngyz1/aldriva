const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadModulesWithMock(mockState) {
  const killSwitchFile = path.join(ROOT, "lib", "visitor-assistant", "kill-switch.ts");
  const limitsFile = path.join(ROOT, "lib", "visitor-assistant", "limits.ts");
  const rateLimitFile = path.join(ROOT, "lib", "rate-limit.ts");
  const settingsFile = path.join(ROOT, "types", "platform-settings.ts");

  const rpcCalls = [];

  const mockAdmin = {
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          if (mockState.settingsThrow) throw new Error("DB error");
          if (mockState.settingsError) return { data: null, error: { message: "err" } };
          return { data: mockState.settingsRow ?? null, error: null };
        },
      };
    },
    async rpc(fnName, params) {
      rpcCalls.push({ fnName, params });
      if (mockState.rpcThrow) throw new Error("RPC down");
      if (mockState.rpcHandler) return mockState.rpcHandler(fnName, params);
      return { data: null, error: { message: "unconfigured" } };
    },
  };

  const mocks = {
    "next/server": {
      NextResponse: {
        json(body, init = {}) {
          return { status: init.status ?? 200, async json() { return body; } };
        },
      },
    },
    [path.join(ROOT, "lib", "supabase-admin.ts")]: {
      createSupabaseAdmin: () => mockAdmin,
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

  for (const f of [killSwitchFile, limitsFile, rateLimitFile, settingsFile]) {
    delete require.cache[f];
  }

  try {
    return {
      killSwitch: require(killSwitchFile),
      limits: require(limitsFile),
      settings: require(settingsFile),
      rpcCalls,
    };
  } finally {
    require.extensions[".ts"] = origExt;
    Module._resolveFilename = origResolve;
    Module._load = origLoad;
  }
}

test("isVisitorAssistantEnabled fails closed for missing/unreadable/non-true values and defaults to false", async () => {
  const { settings } = loadModulesWithMock({});
  assert.equal(settings.DEFAULT_PLATFORM_SETTINGS.visitor_assistant_enabled, "false");
  assert.ok(settings.PLATFORM_SETTING_KEY_SET.has("visitor_assistant_enabled"));

  for (const state of [
    { settingsRow: null },
    { settingsError: true },
    { settingsThrow: true },
    { settingsRow: { value: "false" } },
    { settingsRow: { value: "1" } },
    { settingsRow: { value: "TRUE" } },
    { settingsRow: { value: "" } },
  ]) {
    const { killSwitch } = loadModulesWithMock(state);
    assert.equal(await killSwitch.isVisitorAssistantEnabled(), false);
  }

  const { killSwitch: enabledSwitch } = loadModulesWithMock({ settingsRow: { value: "true" } });
  assert.equal(await enabledSwitch.isVisitorAssistantEnabled(), true);
});

test("checkVisitorIpRateLimits blocks missing IP in production and fails closed on RPC error", async () => {
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    const { limits, rpcCalls } = loadModulesWithMock({
      rpcHandler: () => ({ data: [{ allowed: true, remaining: 10, retry_after: 0 }], error: null }),
    });
    const noIpReq = new Request("http://localhost/api/visitor-assistant/chat", { method: "POST" });
    const missingIpRes = await limits.checkVisitorIpRateLimits(noIpReq);
    assert.equal(missingIpRes.allowed, false);
    assert.equal(missingIpRes.reason, "missing_client_ip");
    assert.equal(rpcCalls.length, 0);

    const withIpReq = new Request("http://localhost/api/visitor-assistant/chat", {
      method: "POST",
      headers: { "x-real-ip": "203.0.113.5" },
    });
    const { limits: failClosedLimits } = loadModulesWithMock({ rpcThrow: true });
    const unavailableRes = await failClosedLimits.checkVisitorIpRateLimits(withIpReq);
    assert.equal(unavailableRes.allowed, false);
    assert.equal(unavailableRes.reason, "unavailable");

    const { limits: okLimits, rpcCalls: okCalls } = loadModulesWithMock({
      rpcHandler: () => ({ data: [{ allowed: true, remaining: 5, retry_after: 0 }], error: null }),
    });
    const okRes = await okLimits.checkVisitorIpRateLimits(withIpReq);
    assert.equal(okRes.allowed, true);
    assert.equal(okCalls.length, 2);
    assert.equal(okCalls[0].params.p_key, "visitorAssistantIpBurst:ip:203.0.113.5");
    assert.equal(okCalls[1].params.p_key, "visitorAssistantIpDaily:ip:203.0.113.5");
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test("consumeVisitorSessionTurn and reserveVisitorModelCall validate limits and fail closed", async () => {
  const { limits, rpcCalls } = loadModulesWithMock({ rpcThrow: true });

  assert.equal((await limits.consumeVisitorSessionTurn("short", 30, 1800)).allowed, false);
  assert.equal((await limits.consumeVisitorSessionTurn("a".repeat(64), 0, 1800)).allowed, false);
  assert.equal((await limits.consumeVisitorSessionTurn("a".repeat(64), -1, 1800)).allowed, false);
  assert.equal((await limits.reserveVisitorModelCall(0)).allowed, false);
  assert.equal((await limits.reserveVisitorModelCall(-5)).allowed, false);
  assert.equal(rpcCalls.length, 0);

  assert.deepEqual(await limits.consumeVisitorSessionTurn("a".repeat(64), 30, 1800), {
    allowed: false,
    reason: "unavailable",
  });
  assert.deepEqual(await limits.reserveVisitorModelCall(200), {
    allowed: false,
    reason: "unavailable",
  });

  const { limits: okLimits } = loadModulesWithMock({
    rpcHandler: (fnName) => {
      if (fnName === "consume_visitor_session_turn") {
        return { data: { allowed: true, count: 1, remaining: 29 }, error: null };
      }
      return { data: { allowed: false, reason: "daily_cap_reached", count: 200 }, error: null };
    },
  });

  assert.deepEqual(await okLimits.consumeVisitorSessionTurn("a".repeat(64), 30, 1800), {
    allowed: true,
    reason: undefined,
    count: 1,
    remaining: 29,
  });
  assert.deepEqual(await okLimits.reserveVisitorModelCall(200), {
    allowed: false,
    reason: "daily_cap_reached",
    count: 200,
    remaining: undefined,
  });
});
