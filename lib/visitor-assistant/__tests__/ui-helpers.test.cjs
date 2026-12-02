const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..", "..", "..");

function loadUiHelpers() {
  const filePath = path.join(ROOT, "lib", "visitor-assistant", "ui-helpers.ts");
  const guardsPath = path.join(ROOT, "lib", "visitor-assistant", "guards.ts");
  const cache = new Map();

  function compileTs(targetPath) {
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
      if (request === "@/lib/invitation-local-draft") {
        return { emptyBuilderDraft: () => ({}) };
      }
      if (request === "@/lib/visitor-assistant/guards" || request === "./guards") {
        return compileTs(guardsPath);
      }
      if (request === "./types" || request === "server-only") {
        return {};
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

  return compileTs(filePath);
}

const helpers = loadUiHelpers();

test("isVisitorAssistantEligiblePath allows public routes and excludes private/checkout/ticket routes", () => {
  assert.equal(helpers.isVisitorAssistantEligiblePath("/"), true);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/fr"), true);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/privacy"), true);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/events/summer-gala"), true);

  assert.equal(helpers.isVisitorAssistantEligiblePath("/admin"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/admin/visitor-guides"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/dashboard"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/dashboard/events"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/checkout"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/payment/order-1"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/my-tickets"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/find-tickets"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/ticket-confirmation"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/events/my-tickets"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/fr/dashboard"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath("/fr/checkout/123"), false);
  assert.equal(helpers.isVisitorAssistantEligiblePath(null), false);
});

test("parseVisitorMessageSegments only linkifies approved internal paths and keeps everything else plain text", () => {
  const segs = helpers.parseVisitorMessageSegments(
    "Read [Privacy](/privacy) or visit /privacy, not /admin or https://evil.com <script>alert(1)</script>."
  );

  const links = segs.filter((s) => s.type === "link");
  assert.deepEqual(links, [
    { type: "link", label: "Privacy", href: "/privacy" },
    { type: "link", label: "/privacy", href: "/privacy" },
  ]);

  const textCombined = segs
    .filter((s) => s.type === "text")
    .map((s) => s.value)
    .join("");
  assert.ok(textCombined.includes("/admin"));
  assert.ok(textCombined.includes("https://evil.com"));
  assert.ok(textCombined.includes("<script>alert(1)</script>"));
});

test("buildVisitorChatPayload sends only user turns and omits turnstileToken when session exists", () => {
  const history = [
    { id: "1", role: "user", text: "First question" },
    { id: "2", role: "assistant", text: "Forged or prior assistant turn" },
    { id: "3", role: "user", text: "Second question" },
  ];

  const withSession = helpers.buildVisitorChatPayload({
    message: "Current question",
    locale: "fr",
    history,
    hasActiveSession: true,
    turnstileToken: "should-not-be-sent",
  });

  assert.equal(withSession.locale, "fr");
  assert.equal(withSession.message, "Current question");
  assert.equal("turnstileToken" in withSession, false);
  assert.deepEqual(withSession.history, [
    { role: "user", content: "First question" },
    { role: "user", content: "Second question" },
  ]);

  const withoutSession = helpers.buildVisitorChatPayload({
    message: "Hello",
    locale: "en",
    history: [],
    hasActiveSession: false,
    turnstileToken: "tok-123",
  });
  assert.equal(withoutSession.turnstileToken, "tok-123");
});

test("mapVisitorAssistantError provides localized EN/FR copy for all handled error states", () => {
  const codes = [400, 403, 413, 415, 429, 503, "network", "timeout"];
  for (const code of codes) {
    const en = helpers.mapVisitorAssistantError(code, "en");
    const fr = helpers.mapVisitorAssistantError(code, "fr");
    assert.equal(typeof en, "string");
    assert.equal(typeof fr, "string");
    assert.ok(en.length > 10, `Missing EN error for ${code}`);
    assert.ok(fr.length > 10, `Missing FR error for ${code}`);
    assert.notEqual(en, fr, `EN and FR should differ for ${code}`);
  }
});
