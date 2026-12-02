const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function createTsLoader(mocks = {}) {
  const cache = new Map();
  const aliasMap = {
    "@/lib/invitation-template-registry": path.join(ROOT, "lib", "invitation-template-registry.ts"),
    "@/lib/visitor-assistant/session": path.join(ROOT, "lib", "visitor-assistant", "session.ts"),
    "./session": path.join(ROOT, "lib", "visitor-assistant", "session.ts"),
    "@/lib/visitor-assistant/guards": path.join(ROOT, "lib", "visitor-assistant", "guards.ts"),
    "./guards": path.join(ROOT, "lib", "visitor-assistant", "guards.ts"),
    "@/lib/visitor-assistant/capabilities": path.join(ROOT, "lib", "visitor-assistant", "capabilities.ts"),
    "./capabilities": path.join(ROOT, "lib", "visitor-assistant", "capabilities.ts"),
    "@/lib/visitor-assistant/engine": path.join(ROOT, "lib", "visitor-assistant", "engine.ts"),
    "./engine": path.join(ROOT, "lib", "visitor-assistant", "engine.ts"),
    "@/lib/visitor-assistant/ui-helpers": path.join(ROOT, "lib", "visitor-assistant", "ui-helpers.ts"),
    "./types": path.join(ROOT, "lib", "visitor-assistant", "types.ts"),
    "./limits": path.join(ROOT, "lib", "visitor-assistant", "limits.ts"),
  };

  function loadTs(relOrAbs) {
    const targetPath = path.isAbsolute(relOrAbs) ? relOrAbs : path.join(ROOT, relOrAbs);
    if (cache.has(targetPath)) return cache.get(targetPath);

    const source = fs.readFileSync(targetPath, "utf8");
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: targetPath,
    });

    const mod = new Module(targetPath);
    mod.filename = targetPath;
    mod.paths = Module._nodeModulePaths(path.dirname(targetPath));
    const origLoad = Module._load;
    Module._load = function (request, parent, isMain) {
      if (request === "server-only") {
        return origLoad.call(this, SERVER_ONLY_STUB, parent, isMain);
      }
      if (request === "@/lib/invitation-local-draft") {
        return { emptyBuilderDraft: () => ({}) };
      }
      if (Object.prototype.hasOwnProperty.call(mocks, request)) {
        return mocks[request];
      }
      if (Object.prototype.hasOwnProperty.call(aliasMap, request)) {
        return loadTs(aliasMap[request]);
      }
      return origLoad.call(this, request, parent, isMain);
    };

    try {
      mod._compile(transpiled.outputText, targetPath);
    } finally {
      Module._load = origLoad;
    }
    cache.set(targetPath, mod.exports);
    return mod.exports;
  }

  return loadTs;
}

function buildRouteMocks(provider, onReserveCall) {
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
    "@/lib/rate-limit": {
      clientIp: () => "203.0.113.10",
      checkRateLimitFailClosed: async () => ({ allowed: true, remaining: 10, retryAfter: 0 }),
    },
    "@/lib/site-url": { getSiteUrl: () => "https://aldriva.com" },
    "@/lib/visitor-assistant/kill-switch": {
      isVisitorAssistantEnabled: async () => true,
    },
    "@/lib/visitor-assistant/limits": {
      VISITOR_SESSION_TTL_SECONDS: 1800,
      checkVisitorIpRateLimits: async () => ({ allowed: true }),
      consumeVisitorSessionTurn: async () => ({ allowed: true, remaining: 29 }),
      reserveVisitorModelCall: async () => {
        onReserveCall?.();
        return { allowed: true, remaining: 199 };
      },
    },
    "./limits": {
      VISITOR_SESSION_TTL_SECONDS: 1800,
      reserveVisitorModelCall: async () => {
        onReserveCall?.();
        return { allowed: true, remaining: 199 };
      },
    },
    "@/lib/visitor-assistant/turnstile": {
      verifyTurnstileToken: async () => ({ ok: true }),
    },
    "./provider": {
      createVisitorGeminiProvider: () => ({ provider, model: "mock-gemini" }),
    },
    "./guides": {
      searchVisitorGuides: async () => [],
    },
    "./registry": {
      getVisitorCreatableEntry: () => undefined,
      listVisitorCreatableEntries: () => [],
    },
    "./invitation-schema": {
      validateInvitationDraftInput: () => ({ ok: false, errors: {} }),
    },
  };
}

test("whole reply path strips host-qualified markdown links like [/about](https://host/about) into clickable plain paths", async () => {
  const prevSecret = process.env.VISITOR_SESSION_SECRET;
  process.env.VISITOR_SESSION_SECRET = "a9K2mP7xQ4vZ8nL1wR5tY3uB6cD0eF9gH";

  try {
    const mockProvider = {
      name: "gemini",
      async toolCall() {
        return { text: "", toolCalls: [] };
      },
      async generateText() {
        return {
          text: "Read [/about](https://staging.aldriva.com/about) or visit [Templates](https://aldriva.com/invitations/templates).",
        };
      },
    };

    const loadTs = createTsLoader(buildRouteMocks(mockProvider));
    const session = loadTs("lib/visitor-assistant/session.ts");
    const route = loadTs("app/api/visitor-assistant/chat/route.ts");
    const uiHelpers = loadTs("lib/visitor-assistant/ui-helpers.ts");

    const minted = session.mintVisitorSessionCookie();
    const res = await route.POST({
      headers: {
        get: (k) => {
          const key = k.toLowerCase();
          if (key === "origin") return "https://aldriva.com";
          if (key === "content-type") return "application/json";
          if (key === "cookie") return `aldriva_visitor_session=${minted.cookieValue}`;
          return null;
        },
      },
      async text() {
        return JSON.stringify({ message: "Where can I learn more?", locale: "en" });
      },
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.reply.includes("["), false);
    assert.equal(body.reply.includes("]("), false);
    assert.equal(body.reply.includes("https://"), false);
    assert.ok(body.reply.includes("/about"));
    assert.ok(body.reply.includes("/invitations/templates"));

    const segments = uiHelpers.parseVisitorMessageSegments(body.reply);
    const links = segments.filter((s) => s.type === "link");
    assert.deepEqual(links, [
      { type: "link", label: "/about", href: "/about" },
      { type: "link", label: "/invitations/templates", href: "/invitations/templates" },
    ]);
  } finally {
    if (prevSecret !== undefined) process.env.VISITOR_SESSION_SECRET = prevSecret;
    else delete process.env.VISITOR_SESSION_SECRET;
  }
});

test("provider 429 / RESOURCE_EXHAUSTED does not retry, logs reason=model_quota status=503, and returns localized capacity message", async () => {
  const prevSecret = process.env.VISITOR_SESSION_SECRET;
  process.env.VISITOR_SESSION_SECRET = "a9K2mP7xQ4vZ8nL1wR5tY3uB6cD0eF9gH";

  try {
    let reserveCount = 0;
    const mockProvider = {
      name: "gemini",
      async toolCall() {
        const err = new Error("Gemini API error 429: RESOURCE_EXHAUSTED");
        err.status = 429;
        throw err;
      },
      async generateText() {
        throw new Error("should not reach generateText");
      },
    };

    const loadTs = createTsLoader(
      buildRouteMocks(mockProvider, () => {
        reserveCount += 1;
      })
    );
    const session = loadTs("lib/visitor-assistant/session.ts");
    const route = loadTs("app/api/visitor-assistant/chat/route.ts");
    const uiHelpers = loadTs("lib/visitor-assistant/ui-helpers.ts");

    const minted = session.mintVisitorSessionCookie();
    const logs = [];
    const origWarn = console.warn;
    console.warn = (...args) => logs.push(args.map((a) => String(a)).join(" "));

    let res;
    try {
      res = await route.POST({
        headers: {
          get: (k) => {
            const key = k.toLowerCase();
            if (key === "origin") return "https://aldriva.com";
            if (key === "content-type") return "application/json";
            if (key === "cookie") return `aldriva_visitor_session=${minted.cookieValue}`;
            return null;
          },
        },
        async text() {
          return JSON.stringify({ message: "Tell me about Aldriva", locale: "en" });
        },
      });
    } finally {
      console.warn = origWarn;
    }

    assert.equal(reserveCount, 1, "must NOT retry and burn a second quota reservation on 429");
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, "model_quota");
    assert.ok(logs.some((l) => l.includes("status=503") && l.includes("reason=model_quota")));

    const enCap = uiHelpers.mapVisitorAssistantError("model_quota", "en");
    const frCap = uiHelpers.mapVisitorAssistantError("model_quota", "fr");
    assert.ok(enCap.toLowerCase().includes("capacity"));
    assert.ok(frCap.toLowerCase().includes("capacité"));
  } finally {
    if (prevSecret !== undefined) process.env.VISITOR_SESSION_SECRET = prevSecret;
    else delete process.env.VISITOR_SESSION_SECRET;
  }
});
