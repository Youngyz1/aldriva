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

const { formatCompactMoney } = require("@/lib/compact-money");

test("compact fundraiser amounts use currency thresholds without truncating cents", () => {
  assert.equal(formatCompactMoney(325, "USD", "en-US"), "$325");
  assert.equal(formatCompactMoney(325.5, "USD", "en-US"), "$325.50");
  assert.equal(formatCompactMoney(1_000, "USD", "en-US"), "$1K");
  assert.equal(formatCompactMoney(1_200, "USD", "en-US"), "$1.2K");
  assert.equal(formatCompactMoney(15_000, "USD", "en-US"), "$15K");
  assert.equal(formatCompactMoney(150_000, "USD", "en-US"), "$150K");
  assert.equal(formatCompactMoney(1_500_000, "USD", "en-US"), "$1.5M");
});

test("compact fundraiser amounts keep French currency placement and separators", () => {
  assert.equal(formatCompactMoney(325, "USD", "fr-FR"), "325 $US");
  assert.equal(formatCompactMoney(1_200, "USD", "fr-FR"), "1,2 k $US");
});
