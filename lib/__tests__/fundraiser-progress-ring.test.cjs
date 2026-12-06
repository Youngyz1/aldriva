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

const { getFundraiserProgressRingState } = require("@/lib/fundraiser-progress-ring");

test("fundraiser progress ring clamps values and switches color at completion", () => {
  assert.deepEqual(getFundraiserProgressRingState(0), {
    value: 0,
    complete: false,
    fromColor: "#84CC16",
    toColor: "#059669",
  });
  assert.equal(getFundraiserProgressRingState(33).value, 33);
  assert.equal(getFundraiserProgressRingState(99).complete, false);
  assert.deepEqual(getFundraiserProgressRingState(100), {
    value: 100,
    complete: true,
    fromColor: "#F97316",
    toColor: "#EAB308",
  });
  assert.equal(getFundraiserProgressRingState(135).value, 100);
  assert.equal(getFundraiserProgressRingState(-12).value, 0);
});
