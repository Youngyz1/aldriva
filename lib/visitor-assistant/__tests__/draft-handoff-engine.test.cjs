const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function createTsLoader(mocks = {}) {
  const cache = new Map();
  const aliasMap = {
    "@/lib/visitor-assistant/capabilities": path.join(ROOT, "lib", "visitor-assistant", "capabilities.ts"),
    "./capabilities": path.join(ROOT, "lib", "visitor-assistant", "capabilities.ts"),
    "@/lib/visitor-assistant/guards": path.join(ROOT, "lib", "visitor-assistant", "guards.ts"),
    "./guards": path.join(ROOT, "lib", "visitor-assistant", "guards.ts"),
    "@/lib/visitor-assistant/invitation-schema": path.join(ROOT, "lib", "visitor-assistant", "invitation-schema.ts"),
    "./invitation-schema": path.join(ROOT, "lib", "visitor-assistant", "invitation-schema.ts"),
    "@/lib/invitation-template-registry": path.join(ROOT, "lib", "invitation-template-registry.ts"),
    "@/lib/invitation-events": path.join(ROOT, "lib", "invitation-events.ts"),
    "./types": path.join(ROOT, "lib", "visitor-assistant", "types.ts"),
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

test("isVisitorDraftHandoffEnabled and status route fail closed by default", async () => {
  const prevSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const prevFlag = process.env.VISITOR_ASSISTANT_DRAFT_HANDOFF_ENABLED;
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
  delete process.env.VISITOR_ASSISTANT_DRAFT_HANDOFF_ENABLED;

  try {
    const loadTs = createTsLoader({
      "next/server": {
        NextResponse: {
          json(body, init = {}) {
            return { status: init.status ?? 200, async json() { return body; } };
          },
        },
      },
      "@/lib/visitor-assistant/kill-switch": {
        isVisitorAssistantEnabled: async () => true,
      },
    });

    const caps = loadTs("lib/visitor-assistant/capabilities.ts");
    const statusRoute = loadTs("app/api/visitor-assistant/status/route.ts");

    assert.equal(caps.isVisitorDraftHandoffEnabled(), false);
    const offBody = await (await statusRoute.GET()).json();
    assert.deepEqual(offBody, { enabled: true });

    process.env.VISITOR_ASSISTANT_DRAFT_HANDOFF_ENABLED = "true";
    assert.equal(caps.isVisitorDraftHandoffEnabled(), true);
    const onBody = await (await statusRoute.GET()).json();
    assert.deepEqual(onBody, { enabled: true, draftHandoffEnabled: true });
  } finally {
    if (prevSiteKey !== undefined) process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = prevSiteKey;
    else delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    if (prevFlag !== undefined) process.env.VISITOR_ASSISTANT_DRAFT_HANDOFF_ENABLED = prevFlag;
    else delete process.env.VISITOR_ASSISTANT_DRAFT_HANDOFF_ENABLED;
  }
});

test("invitation event registry exposes the fixed template browse path", () => {
  const loadTs = createTsLoader();
  const registry = loadTs("lib/visitor-assistant/registry.ts");
  const entry = registry.getVisitorCreatableEntry("invitation_event");
  assert.equal(entry.targetHref, "/invitations/templates");
});

test("runVisitorAssistantTurn attaches draftSummary only when flag is ON and validation passes", async () => {
  const loadTs = createTsLoader({
    "./limits": {
      VISITOR_SESSION_TTL_SECONDS: 1800,
      reserveVisitorModelCall: async () => ({ allowed: true, remaining: 199 }),
    },
    "./provider": { createVisitorGeminiProvider: () => null },
    "./guides": { searchVisitorGuides: async () => [] },
    "./registry": {
      getVisitorCreatableEntry: () => undefined,
      listVisitorCreatableEntries: () => [],
    },
  });

  const engine = loadTs("lib/visitor-assistant/engine.ts");

  function makeDraftProvider(argsObj) {
    let step = 0;
    return {
      name: "gemini",
      async toolCall() {
        step += 1;
        if (step === 1) {
          return {
            text: "",
            toolCalls: [
              {
                id: "tc-draft",
                function: {
                  name: "validate_invitation_draft",
                  arguments: JSON.stringify(argsObj),
                },
              },
            ],
          };
        }
        return { text: "Please review your invitation summary below.", toolCalls: [] };
      },
      async generateText() {
        return { text: "Please review your invitation summary below." };
      },
    };
  }

  const validArgs = {
    title: "Amina & Lucas Engagement",
    templateId: "minimalism-dark-blue",
    eventDate: "2027-06-15",
    venue: "Garden Pavilion",
    city: "Montreal",
  };

  // Flag OFF -> draftSummary omitted
  const offRes = await engine.runVisitorAssistantTurn({
    message: "Prepare my invitation",
    locale: "en",
    draftHandoffEnabled: false,
    providerOverride: { provider: makeDraftProvider(validArgs), model: "mock" },
  });
  assert.equal(offRes.ok, true);
  if (offRes.ok) {
    assert.equal(offRes.draftSummary, undefined);
  }

  // Flag ON + valid fields -> structured draftSummary attached
  const onRes = await engine.runVisitorAssistantTurn({
    message: "Prepare my invitation",
    locale: "en",
    draftHandoffEnabled: true,
    providerOverride: { provider: makeDraftProvider(validArgs), model: "mock" },
  });
  assert.equal(onRes.ok, true);
  if (onRes.ok) {
    assert.deepEqual(onRes.draftSummary, {
      title: "Amina & Lucas Engagement",
      templateId: "minimalism-dark-blue",
      templateName: "Minimalism Dark Blue",
      eventDate: "2027-06-15T00:00:00.000Z",
      venue: "Garden Pavilion",
      city: "Montreal",
    });
  }

  // Flag ON + privileged fields -> validation fails and draftSummary omitted
  const privRes = await engine.runVisitorAssistantTurn({
    message: "Prepare my invitation",
    locale: "en",
    draftHandoffEnabled: true,
    providerOverride: {
      provider: makeDraftProvider({ ...validArgs, status: "published", user_id: "evil" }),
      model: "mock",
    },
  });
  assert.equal(privRes.ok, true);
  if (privRes.ok) {
    assert.equal(privRes.draftSummary, undefined);
  }
});
