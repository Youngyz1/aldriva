const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function loadStatusRoute({ enabled }) {
  const routeFile = path.join(ROOT, "app", "api", "visitor-assistant", "status", "route.ts");
  const source = fs.readFileSync(routeFile, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: routeFile,
  });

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
    "@/lib/visitor-assistant/kill-switch": {
      async isVisitorAssistantEnabled() {
        if (enabled instanceof Error) throw enabled;
        return Boolean(enabled);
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

  return mod.exports.GET;
}

test("GET /api/visitor-assistant/status fails closed when NEXT_PUBLIC_TURNSTILE_SITE_KEY is missing", async () => {
  const prev = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  try {
    const GET = loadStatusRoute({ enabled: true });
    const res = await GET();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), { enabled: false });
  } finally {
    if (prev !== undefined) process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = prev;
  }
});

test("GET /api/visitor-assistant/status fails closed when kill switch is off or throws", async () => {
  const prev = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
  try {
    const GETOff = loadStatusRoute({ enabled: false });
    const resOff = await GETOff();
    assert.equal(resOff.headers.get("cache-control"), "no-store");
    assert.deepEqual(await resOff.json(), { enabled: false });

    const GETErr = loadStatusRoute({ enabled: new Error("db down") });
    const resErr = await GETErr();
    assert.equal(resErr.headers.get("cache-control"), "no-store");
    assert.deepEqual(await resErr.json(), { enabled: false });
  } finally {
    if (prev !== undefined) process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = prev;
    else delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  }
});

test("GET /api/visitor-assistant/status returns enabled:true only when site key and kill switch are both enabled", async () => {
  const prev = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
  try {
    const GET = loadStatusRoute({ enabled: true });
    const res = await GET();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), { enabled: true });
  } finally {
    if (prev !== undefined) process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = prev;
    else delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  }
});
