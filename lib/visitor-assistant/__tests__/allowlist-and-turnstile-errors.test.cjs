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

test("public section allow-list permits listed public routes and excludes all others", () => {
  const allowed = [
    "/",
    "/en",
    "/fr",
    "/about",
    "/platform",
    "/privacy",
    "/terms",
    "/cookies",
    "/login",
    "/signup",
    "/invitations/templates",
    "/invitations/templates/classic-gold",
    "/invitations/promote",
    "/templates",
    "/events",
    "/events/search",
    "/events/city/new-york",
    "/events/summer-gala",
    "/fundraisers",
    "/fundraisers/trending",
    "/fundraisers/community-drive",
    "/articles/launch-post",
    "/businesses/local-cafe",
    "/organizers/aldriva-team",
    "/organizations/city-arts",
    "/org/city-arts",
    "/products",
    "/products/event-guide",
    "/search",
    "/reviews",
    "/sponsors",
    "/things-to-do/newark",
  ];

  for (const p of allowed) {
    assert.equal(helpers.isVisitorAssistantEligiblePath(p), true, `Expected allowed: ${p}`);
  }

  const denied = [
    "/admin",
    "/admin/visitor-guides",
    "/dashboard",
    "/dashboard/events",
    "/checkout",
    "/payment/123",
    "/crypto-pending",
    "/my-tickets",
    "/find-tickets",
    "/ticket-confirmation",
    "/donation-confirmation",
    "/events/my-tickets",
    "/events/summer-gala/staff-scanner",
    "/events/team/accept",
    "/fundraisers/community-drive/donate",
    "/products/library",
    "/products/order-confirmation",
    "/invitation/secret-token",
    "/invitation/preview/tok",
    "/site/my-biz",
    "/rentals/lookup/tok",
    "/kitchen",
    "/courier",
    "/staff/accept",
    "/website-preview/123",
    "/api/visitor-assistant/chat",
    "/some-unknown-private-page",
  ];

  for (const p of denied) {
    assert.equal(helpers.isVisitorAssistantEligiblePath(p), false, `Expected denied: ${p}`);
  }
});

test("mapTurnstileErrorCode maps known and unknown Turnstile codes to EN/FR without exposing raw codes", () => {
  const codes = ["110100", "110200", "200100", "300010", "600010", "999999", undefined];
  for (const code of codes) {
    const en = helpers.mapTurnstileErrorCode(code, "en");
    const fr = helpers.mapTurnstileErrorCode(code, "fr");
    assert.ok(en.length > 10);
    assert.ok(fr.length > 10);
    assert.notEqual(en, fr);
    if (code) {
      assert.equal(en.includes(String(code)), false);
      assert.equal(fr.includes(String(code)), false);
    }
  }
});
