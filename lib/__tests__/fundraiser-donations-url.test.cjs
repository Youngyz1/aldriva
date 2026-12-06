const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../..");
const originalResolveFilename = Module._resolveFilename;

require.extensions[".ts"] = function compileTs(module, filename) {
  const source = require("node:fs").readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(
      this,
      path.join(ROOT, request.slice(2)),
      parent,
      isMain,
      options
    );
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const {
  getDonationModalHref,
  getDonationModalState,
} = require("@/lib/fundraiser-donations");

test("donation popup URL opens each tab and parses a shared link", () => {
  const href = getDonationModalHref(
    "/fr/fundraisers/story",
    "?source=email",
    true,
    "top",
    "#donors"
  );
  assert.equal(href, "/fr/fundraisers/story?source=email&modal=donations&tab=top#donors");
  assert.deepEqual(getDonationModalState("?source=email&modal=donations&tab=top"), {
    open: true,
    tab: "top",
  });
  assert.deepEqual(getDonationModalState("?modal=donations"), {
    open: true,
    tab: "all",
  });
});

test("popup close removes only donation parameters and defaults to All", () => {
  const href = getDonationModalHref(
    "/fundraisers/story",
    "?source=email&modal=donations&tab=top",
    false,
    "top"
  );
  assert.equal(href, "/fundraisers/story?source=email");
  assert.deepEqual(getDonationModalState("?source=email&tab=unknown"), {
    open: false,
    tab: "all",
  });
});
