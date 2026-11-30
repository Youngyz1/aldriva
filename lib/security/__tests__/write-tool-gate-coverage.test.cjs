/**
 * lib/security/__tests__/write-tool-gate-coverage.test.cjs
 *
 * Commit 14a: proves the shared writes gate (assertWritesAllowed,
 * lib/ai/kill-switch.ts) cannot be silently skipped by a new write action.
 *
 * Two independent, registry-metadata-driven checks, never anchored on any
 * message/error text (including "Permission denied" -- the role check is
 * located structurally, by its condition referencing ctx.role plus a throw
 * in its body, not by any string):
 *   1. Set equality: every tool name registered as a write action
 *      (ACTION_REGISTRY + FREE_ACTION_REGISTRY's .toolName) must exactly
 *      equal every switch case in organizer-tools.ts's executeOrganizerTool
 *      dispatcher, MINUS a fixed, hand-reviewed allowlist of read/draft tool
 *      names that do not mutate anything. A write tool added to the switch
 *      without registering it (or vice versa) fails this.
 *   2. Per-function AST check: each registered write function's body must
 *      contain an AWAITED, TOP-LEVEL `assertWritesAllowed(ctx)` statement,
 *      positioned strictly after the role-check if-statement and strictly
 *      before any createSupabaseAdmin(...) call, any `.validate(...)` call,
 *      or any `.execute(...)` call anywhere later in the function body. A
 *      gate call that is missing, too early, unawaited, buried inside a
 *      conditional (not a direct top-level statement), or placed after data
 *      access has already started, fails this.
 *
 * If a registered function's real shape does not match what this test
 * expects to find (no if-statement referencing ctx.role with a throw in its
 * body, for instance), the per-function assertion below fails loudly with
 * the function's own source text in the message -- this is the "STOP and
 * show it" requirement; the test never silently reports pass/fail on a
 * shape it does not understand.
 *
 * Soundness proof (not just running the real file once): checkGateOrdering,
 * the exact function used against the real five functions below, is first
 * exercised against six FABRICATED source snippets covering: no gate call,
 * gate called before the role check, gate called without await, gate called
 * inside a conditional (not top-level), gate called after data access has
 * already started, and a correctly-ordered control case.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../..");
const SERVER_ONLY_STUB = path.join(ROOT, "scripts", "server-only.stub.cjs");
const ORGANIZER_TOOLS = path.join(ROOT, "lib", "ai", "organizer-tools.ts");

const originalResolveFilename = Module._resolveFilename;
require.extensions[".ts"] = function compileTs(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request === "server-only") return SERVER_ONLY_STUB;
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const { ACTION_REGISTRY, FREE_ACTION_REGISTRY } = require("@/lib/ai/registry");

// ── AST helpers ──────────────────────────────────────────────────────────────

function findAll(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  // IMPORTANT: the callback must not return findAll's own result -- ts.forEachChild
  // stops visiting siblings early if its visitor callback returns a truthy value, and
  // an array (even an empty one) is always truthy. Wrapping in a block body discards
  // the return value so every child actually gets visited.
  ts.forEachChild(node, (child) => { findAll(child, predicate, out); });
  return out;
}

/** Every string-literal `case "<name>":` inside executeOrganizerTool's switch. */
function extractSwitchCaseNames(sourceFile) {
  const switchStatements = findAll(sourceFile, ts.isSwitchStatement);
  const names = new Set();
  for (const sw of switchStatements) {
    for (const clause of sw.caseBlock.clauses) {
      if (ts.isCaseClause(clause) && ts.isStringLiteral(clause.expression)) {
        names.add(clause.expression.text);
      }
    }
  }
  return names;
}

/** Finds `export async function <name>(...) { ... }`'s body node. */
function findFunctionBody(sourceFile, name) {
  const decls = findAll(
    sourceFile,
    (n) => ts.isFunctionDeclaration(n) && n.name && n.name.text === name && !!n.body
  );
  return decls.length > 0 ? decls[0].body : null;
}

/** True if `node` is (or contains) a `ctx.role` property access anywhere within it. */
function referencesCtxRole(node) {
  return (
    findAll(
      node,
      (n) =>
        ts.isPropertyAccessExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === "ctx" &&
        n.name.text === "role"
    ).length > 0
  );
}

/**
 * The role check: an if-statement whose CONDITION references ctx.role and
 * whose THEN-branch contains a throw -- located structurally, never by
 * matching any string the throw's message happens to contain.
 */
function findRoleCheckIf(functionBody) {
  const ifStatements = findAll(functionBody, ts.isIfStatement);
  return ifStatements.find(
    (ifStmt) => referencesCtxRole(ifStmt.expression) && findAll(ifStmt.thenStatement, ts.isThrowStatement).length > 0
  );
}

/** Direct (top-level) statements of a Block that are `await assertWritesAllowed(...)`. */
function findTopLevelAwaitedGateStatements(functionBody) {
  const out = [];
  for (const stmt of functionBody.statements) {
    if (!ts.isExpressionStatement(stmt)) continue;
    const expr = stmt.expression;
    if (!ts.isAwaitExpression(expr)) continue;
    const call = expr.expression;
    if (ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === "assertWritesAllowed") {
      out.push(stmt);
    }
  }
  return out;
}

/** Every call to assertWritesAllowed anywhere in the body, top-level or not, awaited or not. */
function findAnyGateCalls(functionBody) {
  return findAll(
    functionBody,
    (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "assertWritesAllowed"
  );
}

/** createSupabaseAdmin(...) calls, or any `.validate(...)`/`.execute(...)` call, anywhere in the body. */
function findDataAccessCalls(functionBody) {
  return findAll(functionBody, (n) => {
    if (!ts.isCallExpression(n)) return false;
    if (ts.isIdentifier(n.expression) && n.expression.text === "createSupabaseAdmin") return true;
    if (ts.isPropertyAccessExpression(n.expression) && (n.expression.name.text === "validate" || n.expression.name.text === "execute")) {
      return true;
    }
    return false;
  });
}

/**
 * Returns a full shape report, never anchored on error-message text:
 *   hasRoleCheck        -- an if-statement on ctx.role with a throw exists
 *   hasAnyGateCall       -- assertWritesAllowed is called ANYWHERE (even if
 *                           mis-placed) -- used to distinguish "missing"
 *                           from "present but malformed"
 *   hasTopLevelAwaitedGate -- at least one call is a proper top-level,
 *                           awaited statement
 *   gateAfterRoleCheck   -- every top-level awaited gate call starts after
 *                           the role-check if-statement
 *   gateBeforeDataAccess -- every top-level awaited gate call starts before
 *                           the earliest createSupabaseAdmin/.validate/.execute call
 *   ok                   -- all of the above, the single pass/fail verdict
 */
function checkGateOrdering(functionBody) {
  const roleCheckIf = findRoleCheckIf(functionBody);
  const anyGateCalls = findAnyGateCalls(functionBody);
  const topLevelAwaitedGates = findTopLevelAwaitedGateStatements(functionBody);
  const dataAccessCalls = findDataAccessCalls(functionBody);

  const hasRoleCheck = !!roleCheckIf;
  const hasAnyGateCall = anyGateCalls.length > 0;
  const hasTopLevelAwaitedGate = topLevelAwaitedGates.length > 0;

  let gateAfterRoleCheck = false;
  let gateBeforeDataAccess = false;
  if (hasRoleCheck && hasTopLevelAwaitedGate) {
    gateAfterRoleCheck = topLevelAwaitedGates.every((stmt) => stmt.getStart() > roleCheckIf.getStart());
    const earliestDataAccess = dataAccessCalls.length > 0 ? Math.min(...dataAccessCalls.map((c) => c.getStart())) : Infinity;
    gateBeforeDataAccess = topLevelAwaitedGates.every((stmt) => stmt.getStart() < earliestDataAccess);
  }

  const ok = hasRoleCheck && hasTopLevelAwaitedGate && gateAfterRoleCheck && gateBeforeDataAccess;
  return { hasRoleCheck, hasAnyGateCall, hasTopLevelAwaitedGate, gateAfterRoleCheck, gateBeforeDataAccess, ok };
}

function parseSnippetAsFunctionBody(snippet) {
  const wrapped = `async function __fixture__() {\n${snippet}\n}`;
  const sourceFile = ts.createSourceFile("fixture.ts", wrapped, ts.ScriptTarget.ES2020, true);
  return findFunctionBody(sourceFile, "__fixture__");
}

// ── Soundness proof: fabricated fixtures, not the real file ────────────────

test("checkGateOrdering: fixture with NO gate call at all is detected as missing", () => {
  const body = parseSnippetAsFunctionBody(`
    if (!x.includes(ctx.role)) { throw new Error("nope"); }
    doSomething();
  `);
  const result = checkGateOrdering(body);
  assert.equal(result.hasRoleCheck, true);
  assert.equal(result.hasAnyGateCall, false);
  assert.equal(result.ok, false);
});

test("checkGateOrdering: fixture with the gate called BEFORE the role check is detected as early/out-of-order", () => {
  const body = parseSnippetAsFunctionBody(`
    await assertWritesAllowed(ctx);
    if (!x.includes(ctx.role)) { throw new Error("nope"); }
    doSomething();
  `);
  const result = checkGateOrdering(body);
  assert.equal(result.hasAnyGateCall, true);
  assert.equal(result.gateAfterRoleCheck, false);
  assert.equal(result.ok, false);
});

test("checkGateOrdering: fixture with the gate called WITHOUT await is detected as not a proper gate call", () => {
  const body = parseSnippetAsFunctionBody(`
    if (!x.includes(ctx.role)) { throw new Error("nope"); }
    assertWritesAllowed(ctx);
    doSomething();
  `);
  const result = checkGateOrdering(body);
  assert.equal(result.hasAnyGateCall, true, "the call exists in the source");
  assert.equal(result.hasTopLevelAwaitedGate, false, "but it is never awaited, so it does not count");
  assert.equal(result.ok, false);
});

test("checkGateOrdering: fixture with the gate buried inside a conditional (not top-level) is detected as not top-level", () => {
  const body = parseSnippetAsFunctionBody(`
    if (!x.includes(ctx.role)) { throw new Error("nope"); }
    if (someCondition) {
      await assertWritesAllowed(ctx);
    }
    doSomething();
  `);
  const result = checkGateOrdering(body);
  assert.equal(result.hasAnyGateCall, true);
  assert.equal(result.hasTopLevelAwaitedGate, false, "the call is awaited but nested inside an if, not a direct statement of the function body");
  assert.equal(result.ok, false);
});

test("checkGateOrdering: fixture with the gate called AFTER data access has already started is detected as too late", () => {
  const body = parseSnippetAsFunctionBody(`
    if (!x.includes(ctx.role)) { throw new Error("nope"); }
    const admin = createSupabaseAdmin();
    await assertWritesAllowed(ctx);
    doSomething();
  `);
  const result = checkGateOrdering(body);
  assert.equal(result.hasTopLevelAwaitedGate, true);
  assert.equal(result.gateAfterRoleCheck, true);
  assert.equal(result.gateBeforeDataAccess, false, "createSupabaseAdmin() already ran before the gate");
  assert.equal(result.ok, false);
});

test("checkGateOrdering: well-ordered control fixture passes", () => {
  const body = parseSnippetAsFunctionBody(`
    if (!x.includes(ctx.role)) { throw new Error("nope"); }
    await assertWritesAllowed(ctx);
    const admin = createSupabaseAdmin();
    doSomething();
  `);
  const result = checkGateOrdering(body);
  assert.equal(result.hasRoleCheck, true);
  assert.equal(result.hasTopLevelAwaitedGate, true);
  assert.equal(result.gateAfterRoleCheck, true);
  assert.equal(result.gateBeforeDataAccess, true);
  assert.equal(result.ok, true);
});

// ── Check 1: registry-derived set === dispatcher-derived write set ─────────

const READ_TOOL_NAMES = new Set([
  "getBusinessSummary",
  "getRevenueSummary",
  "listPaymentsAndRefunds",
  "listRecentOrders",
  "searchMenu",
  "listServicesAndBookings",
  "listVehicles",
  "getFleetSummary",
  "listUpcomingRentalBookings",
  "draftProductDescription",
  "draftSocialPost",
  "draftAnnouncement",
  "list_records",
  "count_records",
  "sum_records",
  "get_record",
]);

const organizerToolsSource = fs.readFileSync(ORGANIZER_TOOLS, "utf8");
const organizerToolsSourceFile = ts.createSourceFile(
  ORGANIZER_TOOLS,
  organizerToolsSource,
  ts.ScriptTarget.ES2020,
  true
);

test("every registered write action's toolName equals the dispatcher's write case set", () => {
  const switchNames = extractSwitchCaseNames(organizerToolsSourceFile);
  const switchWriteNames = new Set([...switchNames].filter((n) => !READ_TOOL_NAMES.has(n)));

  const registryWriteNames = new Set(
    [...ACTION_REGISTRY, ...FREE_ACTION_REGISTRY].map((d) => d.toolName)
  );

  assert.deepEqual(
    [...switchWriteNames].sort(),
    [...registryWriteNames].sort(),
    "the dispatcher's write-shaped switch cases and the registry's declared write actions must be the exact same set"
  );
  // Sanity floor so a vacuous empty-set match can never silently pass this test.
  assert.ok(registryWriteNames.size >= 5, "expected at least the five known write actions to be registered");
});

// ── Check 2: each registered write function's gate is correctly shaped and placed ──

test("every registered write function has a top-level, awaited assertWritesAllowed(ctx) after its role check and before any data access", () => {
  const registryWriteNames = [...new Set([...ACTION_REGISTRY, ...FREE_ACTION_REGISTRY].map((d) => d.toolName))];
  assert.ok(registryWriteNames.length > 0);

  for (const toolName of registryWriteNames) {
    const body = findFunctionBody(organizerToolsSourceFile, toolName);
    assert.ok(body, `expected an exported function named "${toolName}" in organizer-tools.ts`);

    const result = checkGateOrdering(body);
    if (!result.hasRoleCheck) {
      assert.fail(
        `${toolName}: this function's shape does not match what this test expects -- no if-statement whose ` +
        `condition references ctx.role with a throw in its body was found. STOP: real source --\n${body.getText()}`
      );
    }
    assert.ok(
      result.hasAnyGateCall,
      `${toolName}: no call to assertWritesAllowed(...) found anywhere -- this is exactly the "silently skipped" failure mode this test exists to catch`
    );
    assert.ok(
      result.hasTopLevelAwaitedGate,
      `${toolName}: assertWritesAllowed(...) exists but is not called as an awaited, top-level statement of the function body`
    );
    assert.ok(result.gateAfterRoleCheck, `${toolName}: the gate must be called AFTER the role check, not before`);
    assert.ok(
      result.gateBeforeDataAccess,
      `${toolName}: the gate must be called BEFORE any createSupabaseAdmin()/.validate(/.execute( call later in the function`
    );
    assert.ok(result.ok, `${toolName}: overall gate-ordering check failed`);
  }
});

// ── No gate inside executeOrganizerTool itself ──────────────────────────────

test("executeOrganizerTool's own dispatcher body does not call assertWritesAllowed directly", () => {
  const body = findFunctionBody(organizerToolsSourceFile, "executeOrganizerTool");
  assert.ok(body, "expected executeOrganizerTool to exist");
  const gateCalls = findAnyGateCalls(body);
  assert.equal(
    gateCalls.length,
    0,
    "the gate belongs inside each write function (after its own role check), not in the central dispatcher"
  );
});
