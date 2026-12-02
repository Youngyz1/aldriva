const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadHealthRoute(state) {
  const routeFile = path.join(ROOT, "app", "api", "admin", "visitor-assistant", "health", "route.ts");
  const source = fs.readFileSync(routeFile, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: routeFile,
  });

  const rpcCalls = [];
  let dbTouched = false;

  const mocks = {
    "next/server": {
      NextResponse: {
        json(body, init = {}) {
          const headers = new Map(Object.entries(init.headers ?? {}));
          return {
            status: init.status ?? 200,
            headers: {
              get(name) {
                for (const [k, v] of headers.entries()) {
                  if (k.toLowerCase() === name.toLowerCase()) return v;
                }
                return null;
              },
            },
            async json() {
              return body;
            },
          };
        },
      },
    },
    "@/lib/auth": {
      async isAdmin() {
        return Boolean(state.isAdmin);
      },
    },
    "@/lib/supabase-admin": {
      createSupabaseAdmin() {
        dbTouched = true;
        return {
          async rpc(fnName, params) {
            rpcCalls.push({ fnName, params });
            if (state.rpcError) {
              return { data: null, error: { message: "rpc error" } };
            }
            return { data: { allowed: false, reason: "invalid_params" }, error: null };
          },
          from() {
            return {
              select() {
                return {
                  async eq() {
                    return {
                      data: state.publishedRows ?? [],
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      },
    },
    "@/lib/visitor-assistant/kill-switch": {
      async isVisitorAssistantEnabled() {
        return Boolean(state.killSwitchEnabled);
      },
    },
    "@/lib/visitor-assistant/provider": {
      getVisitorGeminiConfig() {
        return state.providerConfigured ? { apiKey: "k", model: "m" } : null;
      },
    },
    "@/lib/visitor-assistant/session": {
      getValidatedVisitorSessionSecret() {
        return state.sessionSecretValid ? { ok: true, secret: "s" } : { ok: false, reason: "weak_secret" };
      },
    },
  };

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

  return {
    GET: mod.exports.GET,
    getRpcCalls: () => rpcCalls,
    wasDbTouched: () => dbTouched,
  };
}

test("GET /api/admin/visitor-assistant/health denies non-admins before touching DB or env", async () => {
  const { GET, wasDbTouched } = loadHealthRoute({ isAdmin: false });
  const res = await GET();
  assert.equal(res.status, 403);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(wasDbTouched(), false);
});

test("GET /api/admin/visitor-assistant/health returns only booleans and counts without secret values", async () => {
  const keys = [
    "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    "TURNSTILE_SECRET_KEY",
    "VISITOR_SESSION_SECRET",
    "VISITOR_GEMINI_API_KEY",
    "VISITOR_GEMINI_MODEL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));

  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "SUPER_SECRET_SITE_VALUE";
  process.env.TURNSTILE_SECRET_KEY = "SUPER_SECRET_TURNSTILE_VALUE";
  process.env.VISITOR_SESSION_SECRET = "SUPER_SECRET_SESSION_VALUE_1234567890123456";
  process.env.VISITOR_GEMINI_API_KEY = "SUPER_SECRET_GEMINI_KEY";
  process.env.VISITOR_GEMINI_MODEL = "gemini-2.5-flash";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "SUPER_SECRET_SERVICE_ROLE";

  try {
    const { GET, getRpcCalls } = loadHealthRoute({
      isAdmin: true,
      killSwitchEnabled: true,
      providerConfigured: true,
      sessionSecretValid: true,
      publishedRows: [
        { title_en: "EN 1", body_en: "Body 1", title_fr: "FR 1", body_fr: "Corps 1" },
        { title_en: "EN 2", body_en: "Body 2", title_fr: "", body_fr: "" },
      ],
    });

    const res = await GET();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");

    const body = await res.json();
    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes("SUPER_SECRET"), false);
    assert.equal(serialized.includes("gemini-2.5-flash"), false);

    assert.deepEqual(body.env, {
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: true,
      TURNSTILE_SECRET_KEY: true,
      VISITOR_SESSION_SECRET: true,
      VISITOR_GEMINI_API_KEY: true,
      VISITOR_GEMINI_MODEL: true,
      SUPABASE_SERVICE_ROLE_KEY: true,
    });
    assert.equal(body.sessionSecretValid, true);
    assert.equal(body.providerConfigured, true);
    assert.equal(body.killSwitchEnabled, true);
    assert.deepEqual(body.rpcs, {
      consumeVisitorSessionTurnCallable: true,
      reserveVisitorModelCallCallable: true,
    });
    assert.deepEqual(body.publishedGuides, { en: 2, fr: 1 });

    // Confirm RPCs were probed with invalid zero/empty limits so nothing was consumed
    const calls = getRpcCalls();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], {
      fnName: "consume_visitor_session_turn",
      params: { p_session_hash: "", p_max_messages: 0, p_ttl_seconds: 0 },
    });
    assert.deepEqual(calls[1], {
      fnName: "reserve_visitor_model_call",
      params: { p_daily_cap: 0 },
    });
  } finally {
    for (const k of keys) {
      if (saved[k] !== undefined) process.env[k] = saved[k];
      else delete process.env[k];
    }
  }
});
