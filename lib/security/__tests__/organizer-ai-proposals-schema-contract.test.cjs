/**
 * lib/security/__tests__/organizer-ai-proposals-schema-contract.test.cjs
 *
 * Schema-contract test for every table the Organizer AI agent path writes (generalized
 * from a single-table check born out of the live Confirm bug: migration_270's status CHECK
 * allowed only ('pending','confirmed','rejected','expired'), but confirmActionProposalAction's
 * atomic claim/finalize/failure flow (lib/actions/organizer-ai.ts) writes 'executing' and
 * 'failed' too. On the real database the claim UPDATE's CHECK violation was indistinguishable
 * from "0 rows matched" in the code's handling, so every proposal stayed 'pending' forever.
 * The in-memory unit-test mock has no CHECK constraint to violate, so no unit test caught it.
 *
 * This test:
 *  1. Statically parses lib/actions/organizer-ai.ts + lib/ai/organizer-tools.ts via the
 *     TypeScript compiler API to find every table, column, and (for organizer_ai_proposals)
 *     literal status string the agent path writes.
 *  2. Parses every db/migration_*.sql file (CREATE TABLE and ALTER TABLE ... ADD COLUMN) to
 *     build the real, currently-known column set per table across the whole migration
 *     history — not just migration_270.
 *  3. Asserts every written table exists, every written column exists on that table, and
 *     every organizer_ai_proposals status value is allowed by the (270+272) CHECK.
 *
 * Caveat: columns are tracked as "ever added", not simulated through DROP/RENAME COLUMN —
 * acceptable for this purpose (catching a column/table that was never created at all, which
 * is what actually happened with migration_270's status CHECK), not a full schema replay.
 *
 * Before migration 272 existed, the status half of this test failed on exactly this code —
 * 'executing' and 'failed' were not in the CHECK. It passes once migration_272's widened
 * CHECK is present. See db/tests/migration_272_checks.sql for the live-database verification
 * queries the migration owner runs after applying it by hand.
 *
 * 4. (Registry addendum) Also asserts every lib/ai/registry/index.ts ENTITY_REGISTRY entry's
 *    safeColumns and every ACTION_REGISTRY entry's field keys are free of denylisted
 *    (money/personal-data/token-shaped) columns, unless explicitly reviewed via
 *    REVIEWED_COLUMN_EXCEPTIONS (lib/ai/registry/column-policy.ts). The registry is empty as
 *    of this commit, so this currently passes vacuously — it becomes load-bearing the moment
 *    a commit ports a real entry in.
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

// Only needed for the registry-addendum section below (requires @/lib/ai/registry, which
// pulls in "server-only" and .ts imports) — the rest of this file parses source text
// statically via the TS compiler API and never requires() anything.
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

// ── 1. Parse every migration for the real, current (schema-wide) column map ─

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function parseQuotedList(listText) {
  return [...listText.matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

function allMigrationFiles() {
  const dbDir = path.join(ROOT, "db");
  return fs
    .readdirSync(dbDir)
    .filter((f) => /^migration_.*\.sql$/.test(f) && !f.includes("_rollback"))
    .map((f) => path.join(dbDir, f));
}

/** table name -> Set of column names, built from CREATE TABLE across every migration. */
function parseAllCreateTableColumns() {
  const tables = new Map();
  const createRe = /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/g;
  for (const file of allMigrationFiles()) {
    const sql = fs.readFileSync(file, "utf8");
    let m;
    while ((m = createRe.exec(sql))) {
      const tableName = m[1];
      const cols = splitTopLevel(m[2])
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) => c.split(/\s+/)[0]);
      const set = tables.get(tableName) || new Set();
      for (const c of cols) set.add(c);
      tables.set(tableName, set);
    }
  }
  return tables;
}

/** Adds every ALTER TABLE ... ADD COLUMN [IF NOT EXISTS] <col> found across every migration. */
function addAlterTableColumns(tables) {
  const stmtRe = /ALTER TABLE\s+(?:ONLY\s+)?(?:public\.)?(\w+)\s+([\s\S]*?);/g;
  const colRe = /ADD COLUMN(?:\s+IF NOT EXISTS)?\s+(\w+)/gi;
  for (const file of allMigrationFiles()) {
    const sql = fs.readFileSync(file, "utf8");
    let m;
    while ((m = stmtRe.exec(sql))) {
      const tableName = m[1];
      const body = m[2];
      if (!/ADD COLUMN/i.test(body)) continue;
      const set = tables.get(tableName) || new Set();
      let cm;
      colRe.lastIndex = 0;
      while ((cm = colRe.exec(body))) set.add(cm[1]);
      tables.set(tableName, set);
    }
  }
}

function parseBaseStatusCheck(sql) {
  const match = sql.match(/status TEXT NOT NULL DEFAULT 'pending' CHECK \(status IN \(([^)]+)\)\)/);
  if (!match) {
    throw new Error("Could not find the base status CHECK in migration_270");
  }
  return parseQuotedList(match[1]);
}

function parseReplacementStatusCheck(sql) {
  const match = sql.match(/ADD CONSTRAINT organizer_ai_proposals_status_check\s*\n?\s*CHECK \(status IN \(([^)]+)\)\)/);
  if (!match) {
    throw new Error("Could not find the replacement status CHECK in migration_272");
  }
  return parseQuotedList(match[1]);
}

const schemaTables = parseAllCreateTableColumns();
addAlterTableColumns(schemaTables);

const migration270Path = path.join(ROOT, "db", "migration_270_organizer_ai_proposals.sql");
const migration272Path = path.join(ROOT, "db", "migration_272_organizer_ai_proposals_status.sql");
const migration270Sql = fs.readFileSync(migration270Path, "utf8");
const migration272Exists = fs.existsSync(migration272Path);
const allowedProposalStatuses = migration272Exists
  ? parseReplacementStatusCheck(fs.readFileSync(migration272Path, "utf8"))
  : parseBaseStatusCheck(migration270Sql);

// ── 2. Statically parse the TypeScript source for every table write ────────

function findCallExpressions(node, out) {
  if (ts.isCallExpression(node)) out.push(node);
  ts.forEachChild(node, (child) => findCallExpressions(child, out));
}

/** Walks an .update(...)/.insert(...) call's chain back to find the .from("tableName") it targets. */
function findSourceTable(call) {
  let node = call.expression;
  while (node) {
    if (ts.isPropertyAccessExpression(node)) {
      node = node.expression;
    } else if (ts.isCallExpression(node)) {
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "from" &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        return node.arguments[0].text;
      }
      node = node.expression;
    } else {
      break;
    }
  }
  return null;
}

/** Every .update(...)/.insert(...) call site in a file, whichever table it targets. */
function findAllWrites(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.ES2020, true);
  const calls = [];
  findCallExpressions(sourceFile, calls);

  const writes = [];
  for (const call of calls) {
    if (!ts.isPropertyAccessExpression(call.expression)) continue;
    const methodName = call.expression.name.text;
    if (methodName !== "update" && methodName !== "insert") continue;
    const table = findSourceTable(call);
    if (!table) continue;

    const arg = call.arguments[0];
    if (!arg || !ts.isObjectLiteralExpression(arg)) continue;

    const columns = [];
    const statusValues = [];
    for (const prop of arg.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      const name =
        ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : prop.name.getText(sourceFile);
      columns.push(name);
      if (name === "status" && ts.isStringLiteral(prop.initializer)) {
        statusValues.push(prop.initializer.text);
      }
    }
    const { line } = sourceFile.getLineAndCharacterOfPosition(call.getStart());
    writes.push({
      file: path.relative(ROOT, filePath).split(path.sep).join("/"),
      line: line + 1,
      method: methodName,
      table,
      columns,
      statusValues,
    });
  }
  return writes;
}

const codeFiles = [
  path.join(ROOT, "lib", "actions", "organizer-ai.ts"),
  path.join(ROOT, "lib", "ai", "organizer-tools.ts"),
];

const allWrites = codeFiles.flatMap((f) => findAllWrites(f));

// ── 3. The contract ──────────────────────────────────────────────────────────

test("agent-path schema contract: the scanner found write call sites in both files (sanity check)", () => {
  assert.ok(allWrites.length >= 9, `expected at least 9 write call sites, found ${allWrites.length}`);
  const files = new Set(allWrites.map((w) => w.file));
  assert.ok(files.has("lib/actions/organizer-ai.ts"), "must find writes in lib/actions/organizer-ai.ts");
  assert.ok(files.has("lib/ai/organizer-tools.ts"), "must find writes in lib/ai/organizer-tools.ts");
});

test("agent-path schema contract: every table the agent path writes exists in the migrations", () => {
  const offenders = [];
  const seen = new Set();
  for (const w of allWrites) {
    const key = `${w.table}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!schemaTables.has(w.table)) {
      offenders.push(`${w.file}:${w.line} writes table '${w.table}', not found in any db/migration_*.sql CREATE TABLE`);
    }
  }
  assert.deepEqual(offenders, [], `tables missing from the migrations:\n${offenders.join("\n")}`);
});

test("agent-path schema contract: every column the agent path writes exists on that table", () => {
  const offenders = [];
  for (const w of allWrites) {
    const columns = schemaTables.get(w.table);
    for (const column of w.columns) {
      if (!columns || !columns.has(column)) {
        offenders.push(`${w.file}:${w.line} writes ${w.table}.${column}, not found in any CREATE TABLE/ADD COLUMN for '${w.table}'`);
      }
    }
  }
  assert.deepEqual(offenders, [], `columns missing from the table schemas:\n${offenders.join("\n")}`);
});

test("agent-path schema contract: every organizer_ai_proposals status value the code assigns is allowed by the CHECK", () => {
  const offenders = [];
  for (const w of allWrites) {
    if (w.table !== "organizer_ai_proposals") continue;
    for (const status of w.statusValues) {
      if (!allowedProposalStatuses.includes(status)) {
        offenders.push(`${w.file}:${w.line} sets status '${status}', not in CHECK (${allowedProposalStatuses.join(", ")})`);
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `status values rejected by the CHECK constraint:\n${offenders.join("\n")}\n` +
      (migration272Exists
        ? "(parsed migration_272's replacement CHECK)"
        : "(migration_272 not found — parsed migration_270's original CHECK only)")
  );
});

// ── 4. Registry addendum ────────────────────────────────────────────────────

test("registry schema contract: no ENTITY_REGISTRY safeColumns entry is denylisted without a reviewed exception", () => {
  const { ENTITY_REGISTRY, findDenylistedColumns } = require("@/lib/ai/registry");
  const offenders = [];
  for (const entity of ENTITY_REGISTRY) {
    const hits = findDenylistedColumns(entity.table, entity.safeColumns);
    for (const column of hits) {
      offenders.push(`${entity.toolName} (table '${entity.table}') exposes denylisted column '${column}'`);
    }
  }
  assert.deepEqual(offenders, [], `denylisted columns exposed by read entities:\n${offenders.join("\n")}`);
});

test("registry schema contract: no ACTION_REGISTRY field is denylisted without a reviewed exception", () => {
  const { ACTION_REGISTRY, findDenylistedColumns } = require("@/lib/ai/registry");
  const offenders = [];
  for (const action of ACTION_REGISTRY) {
    const fieldNames = Object.keys(action.fields);
    const hits = findDenylistedColumns(action.table, fieldNames);
    for (const column of hits) {
      offenders.push(`${action.type} (table '${action.table}') writes denylisted column '${column}'`);
    }
  }
  assert.deepEqual(offenders, [], `denylisted columns writable by actions:\n${offenders.join("\n")}`);
});

test("registry schema contract: no ACTION_REGISTRY writableColumns entry is denylisted without a write exception naming that exact action", () => {
  // Deliberately uses findDenylistedWritableColumns, NOT findDenylistedColumns: the
  // general read exception (REVIEWED_COLUMN_EXCEPTIONS, e.g. menu_items.price being
  // readable by searchMenu) must never silently also authorize a write. Only
  // REVIEWED_WRITE_EXCEPTIONS, keyed to one specific action type per column, can clear
  // a denylisted writableColumns entry.
  const { ACTION_REGISTRY, findDenylistedWritableColumns } = require("@/lib/ai/registry");
  const offenders = [];
  for (const action of ACTION_REGISTRY) {
    if (!action.writableColumns) continue;
    const hits = findDenylistedWritableColumns(action.table, action.writableColumns, action.type);
    for (const column of hits) {
      offenders.push(`${action.type} (table '${action.table}') writableColumns includes denylisted column '${column}' with no write exception naming it`);
    }
  }
  assert.deepEqual(offenders, [], `denylisted columns in writableColumns:\n${offenders.join("\n")}`);
});

test("registry schema contract: price_change is registered with its reviewed menu_items.price write exception intact", () => {
  // Guards against two distinct regressions: price_change silently disappearing from
  // ACTION_REGISTRY (this whole file's rationale was a real bug found by exactly this
  // kind of static check), and its writableColumns drifting away from the one column
  // its REVIEWED_WRITE_EXCEPTIONS entry actually names.
  const { ACTION_REGISTRY, REVIEWED_WRITE_EXCEPTIONS } = require("@/lib/ai/registry");
  const priceChange = ACTION_REGISTRY.find((a) => a.type === "price_change");
  assert.ok(priceChange, "price_change must be registered in ACTION_REGISTRY");
  assert.ok(
    [...priceChange.writableColumns].includes("price"),
    "price_change.writableColumns must include 'price'"
  );
  assert.equal(
    REVIEWED_WRITE_EXCEPTIONS.get(`${priceChange.table}.price`),
    "price_change",
    "menu_items.price's write exception must name price_change exactly"
  );
});

test("registry schema contract: promo_code_create is registered with all three of its reviewed money-column write exceptions intact", () => {
  const { ACTION_REGISTRY, REVIEWED_WRITE_EXCEPTIONS } = require("@/lib/ai/registry");
  const promoCodeCreate = ACTION_REGISTRY.find((a) => a.type === "promo_code_create");
  assert.ok(promoCodeCreate, "promo_code_create must be registered in ACTION_REGISTRY");
  for (const column of ["min_subtotal_minor", "fixed_off_minor", "fixed_currency"]) {
    assert.ok(
      [...promoCodeCreate.writableColumns].includes(column),
      `promo_code_create.writableColumns must include '${column}'`
    );
    assert.equal(
      REVIEWED_WRITE_EXCEPTIONS.get(`${promoCodeCreate.table}.${column}`),
      "promo_code_create",
      `${promoCodeCreate.table}.${column}'s write exception must name promo_code_create exactly`
    );
  }
});
