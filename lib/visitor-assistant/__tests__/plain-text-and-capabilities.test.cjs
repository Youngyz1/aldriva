const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");

function compileVisitorModules() {
  const cache = new Map();
  const mapAlias = {
    "@/lib/visitor-assistant/capabilities": path.join(ROOT, "lib", "visitor-assistant", "capabilities.ts"),
    "./capabilities": path.join(ROOT, "lib", "visitor-assistant", "capabilities.ts"),
    "@/lib/invitation-template-registry": path.join(ROOT, "lib", "invitation-template-registry.ts"),
    "@/lib/visitor-assistant/guards": path.join(ROOT, "lib", "visitor-assistant", "guards.ts"),
    "./guards": path.join(ROOT, "lib", "visitor-assistant", "guards.ts"),
    "./types": path.join(ROOT, "lib", "visitor-assistant", "types.ts"),
    "./ui-helpers": path.join(ROOT, "lib", "visitor-assistant", "ui-helpers.ts"),
  };

  function loadTs(targetPath, extraMocks = {}) {
    const key = `${targetPath}:${Object.keys(extraMocks).join(",")}`;
    if (cache.has(key)) return cache.get(key);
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
      if (Object.prototype.hasOwnProperty.call(extraMocks, request)) {
        return extraMocks[request];
      }
      if (Object.prototype.hasOwnProperty.call(mapAlias, request)) {
        return loadTs(mapAlias[request], extraMocks);
      }
      return origLoad.call(this, request, parent, isMain);
    };
    try {
      mod._compile(transpiled.outputText, targetPath);
    } finally {
      Module._load = origLoad;
    }
    cache.set(key, mod.exports);
    return mod.exports;
  }

  return { loadTs };
}

const { loadTs } = compileVisitorModules();
const capabilities = loadTs(path.join(ROOT, "lib", "visitor-assistant", "capabilities.ts"));
const guards = loadTs(path.join(ROOT, "lib", "visitor-assistant", "guards.ts"));
const uiHelpers = loadTs(path.join(ROOT, "lib", "visitor-assistant", "ui-helpers.ts"));

test("greeting and capability copy share a single source and point to /invitations/templates without claiming draft saving", () => {
  assert.equal(capabilities.VISITOR_DRAFT_CREATION_IN_CHAT_ENABLED, false);
  for (const locale of ["en", "fr"]) {
    const copy = capabilities.getVisitorAssistantCapabilityCopy(locale);
    assert.ok(copy.greeting.includes("/invitations/templates"));
    assert.equal(/save.*draft|enregistrer.*brouillon/i.test(copy.greeting), false);
    assert.ok(copy.noGuideFound.includes("/about"));
    assert.ok(copy.noGuideFound.includes("/platform"));
  }

  const widgetSrc = fs.readFileSync(
    path.join(ROOT, "components", "visitor-assistant", "VisitorAssistantWidget.tsx"),
    "utf8"
  );
  assert.ok(widgetSrc.includes("@/lib/visitor-assistant/capabilities"));
  assert.ok(widgetSrc.includes("getVisitorAssistantCapabilityCopy"));
});

test("stripVisitorMarkdown and screenVisitorOutput strip markdown from model-style replies while keeping paragraph breaks and plain paths", () => {
  const sample = [
    "## Private Invitations",
    "",
    "**Aldriva** lets you start at [Templates](/invitations/templates) or visit [/about](/about).",
    "",
    "- Pick a `minimalism-dark-blue` design",
    "* Add your *event* details",
    "• Share your _private_ link",
    "",
    "### Learn More",
    "Visit /platform for details.",
  ].join("\n");

  const stripped = guards.stripVisitorMarkdown(sample);
  assert.equal(stripped.includes("##"), false);
  assert.equal(stripped.includes("**"), false);
  assert.equal(stripped.includes("`"), false);
  assert.equal(stripped.includes("[Templates]("), false);
  assert.equal(/(^|\n)[- *•] /m.test(stripped), false);
  assert.ok(stripped.includes("\n\n"));
  assert.ok(stripped.includes("Templates (/invitations/templates)"));
  assert.ok(stripped.includes("/about"));
  assert.ok(stripped.includes("/platform"));

  const screened = guards.screenVisitorOutput(sample, "en");
  assert.equal(screened.ok, true);
  if (screened.ok) {
    assert.equal(screened.text, stripped);
  }
});

test("parseVisitorMessageSegments links stripped approved internal paths as plain paths and leaves unapproved paths plain text", () => {
  const plainReply = guards.stripVisitorMarkdown(
    "Start at [Templates](/invitations/templates), read [/about](/about) or /platform, not /admin."
  );
  const segments = uiHelpers.parseVisitorMessageSegments(plainReply);
  const links = segments.filter((s) => s.type === "link");
  assert.deepEqual(links, [
    { type: "link", label: "/invitations/templates", href: "/invitations/templates" },
    { type: "link", label: "/about", href: "/about" },
    { type: "link", label: "/platform", href: "/platform" },
  ]);
  const fullText = segments.map((s) => (s.type === "link" ? s.label : s.value)).join("");
  assert.ok(fullText.includes("/admin"));
});

test("runVisitorAssistantTurn returns localized no-guide-found reply offering /about or /platform in EN and FR when search_visitor_guides finds nothing", async () => {
  for (const locale of ["en", "fr"]) {
    const engine = loadTs(path.join(ROOT, "lib", "visitor-assistant", "engine.ts"), {
      "./guides": {
        async searchVisitorGuides() {
          return [];
        },
      },
      "./limits": {
        async reserveVisitorModelCall() {
          return { allowed: true, remaining: 199 };
        },
      },
      "./provider": {
        createVisitorGeminiProvider() {
          return null;
        },
      },
      "./registry": {
        getVisitorCreatableEntry() {
          return undefined;
        },
        listVisitorCreatableEntries() {
          return [];
        },
      },
      "./invitation-schema": {
        validateInvitationDraftInput() {
          return { ok: false, errors: {} };
        },
      },
    });

    let step = 0;
    const mockProvider = {
      name: "gemini",
      async toolCall() {
        step += 1;
        if (step === 1) {
          return {
            text: "",
            toolCalls: [
              {
                id: "tc-1",
                function: {
                  name: "search_visitor_guides",
                  arguments: JSON.stringify({ query: "nonexistent topic" }),
                },
              },
            ],
          };
        }
        return { text: "## Invented Heading\nSome ungrounded claim.", toolCalls: [] };
      },
      async generateText() {
        return { text: "## Invented Heading\nSome ungrounded claim." };
      },
    };

    const res = await engine.runVisitorAssistantTurn({
      message: locale === "fr" ? "Une question sans guide ?" : "A question with no guide?",
      locale,
      providerOverride: { provider: mockProvider, model: "mock-gemini" },
    });

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(
        res.reply,
        capabilities.getVisitorAssistantCapabilityCopy(locale).noGuideFound
      );
      assert.ok(res.reply.includes("/about"));
      assert.ok(res.reply.includes("/platform"));
    }
  }
});
