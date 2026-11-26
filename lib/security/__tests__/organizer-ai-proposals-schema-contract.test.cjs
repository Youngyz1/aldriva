/**
 * lib/security/__tests__/organizer-ai-proposals-schema-contract.test.cjs
 *
 * Schema-contract test for organizer_ai_proposals (Stage: organizer AI Confirm bug).
 *
 * The live Confirm bug: migration_270's status CHECK allowed only
 * ('pending','confirmed','rejected','expired'), but confirmActionProposalAction's atomic
 * claim/finalize/failure flow (lib/actions/organizer-ai.ts) writes 'executing' and 'failed'
 * too. On a real Postgres database the claim UPDATE's CHECK violation was indistinguishable
 * from "0 rows matched" in the code's handling, so every proposal stayed 'pending' forever.
 * The in-memory unit-test mock has no CHECK constraint to violate, so no unit test caught it.
 *
 * This test parses the actual SQL migration files (db/migration_270_organizer_ai_proposals.sql,
 * and db/migration_272_organizer_ai_proposals_status.sql if present — the latter's CHECK
 * replaces the former's) to derive the real, currently-defined schema, and statically parses
 * lib/actions/organizer-ai.ts + lib/ai/organizer-tools.ts via the TypeScript compiler API to
 * find every literal status string and every column name written to organizer_ai_proposals.
 * Every status the code assigns must be in the CHECK; every column the code writes must exist.
 *
 * Before migration 272 existed, this test (parsing migration_270 alone) failed on exactly
 * this code — 'executing' and 'failed' were not in the CHECK. It passes once migration_272's
 * widened CHECK is present. See db/tests/migration_272_checks.sql for the live-database
 * verification queries the migration owner runs after applying it by hand.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../..");

// ── 1. Parse the SQL migrations for the real, current schema ───────────────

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

function parseTableColumns(sql, tableName) {
  const re = new RegExp(
    `CREATE TABLE IF NOT EXISTS public\\.${tableName} \\(([\\s\\S]*?)\\n\\);`
  );
  const match = sql.match(re);
  if (!match) {
    throw new Error(`Could not find CREATE TABLE for ${tableName} in migration SQL`);
  }
  return splitTopLevel(match[1])
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => chunk.split(/\s+/)[0]);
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

const migration270Path = path.join(ROOT, "db", "migration_270_organizer_ai_proposals.sql");
const migration272Path = path.join(ROOT, "db", "migration_272_organizer_ai_proposals_status.sql");

const migration270Sql = fs.readFileSync(migration270Path, "utf8");
const schemaColumns = parseTableColumns(migration270Sql, "organizer_ai_proposals");

const migration272Exists = fs.existsSync(migration272Path);
const allowedStatuses = migration272Exists
  ? parseReplacementStatusCheck(fs.readFileSync(migration272Path, "utf8"))
  : parseBaseStatusCheck(migration270Sql);

// ── 2. Statically parse the TypeScript source for every write to the table ──

function findCallExpressions(node, out) {
  if (ts.isCallExpression(node)) out.push(node);
  ts.forEachChild(node, (child) => findCallExpressions(child, out));
}

/** True if `call` (an .update(...)/.insert(...) CallExpression) chains back to .from(tableName). */
function chainStartsFromTable(call, tableName) {
  let node = call.expression;
  while (node) {
    if (ts.isPropertyAccessExpression(node)) {
      node = node.expression;
    } else if (ts.isCallExpression(node)) {
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "from" &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0]) &&
        node.arguments[0].text === tableName
      ) {
        return true;
      }
      node = node.expression;
    } else {
      break;
    }
  }
  return false;
}

function findProposalWrites(filePath, tableName) {
  const source = fs.readFileSync(filePath, "utf8");
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.ES2020, true);
  const calls = [];
  findCallExpressions(sourceFile, calls);

  const writes = [];
  for (const call of calls) {
    if (!ts.isPropertyAccessExpression(call.expression)) continue;
    const methodName = call.expression.name.text;
    if (methodName !== "update" && methodName !== "insert") continue;
    if (!chainStartsFromTable(call, tableName)) continue;

    const arg = call.arguments[0];
    if (!arg || !ts.isObjectLiteralExpression(arg)) continue;

    const columns = [];
    const statusValues = [];
    for (const prop of arg.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      const name = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : prop.name.getText(sourceFile);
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

const allWrites = codeFiles.flatMap((f) => findProposalWrites(f, "organizer_ai_proposals"));

// ── 3. The contract ──────────────────────────────────────────────────────────

test("organizer_ai_proposals schema contract: every write found at least one call site in each scanned file", () => {
  // Sanity check on the scanner itself — if this fails, the AST walk stopped matching the
  // code's shape and the assertions below would be vacuously true.
  assert.ok(allWrites.length >= 9, `expected at least 9 write call sites, found ${allWrites.length}`);
  const files = new Set(allWrites.map((w) => w.file));
  assert.ok(files.has("lib/actions/organizer-ai.ts"), "must find writes in lib/actions/organizer-ai.ts");
  assert.ok(files.has("lib/ai/organizer-tools.ts"), "must find writes in lib/ai/organizer-tools.ts");
});

test("organizer_ai_proposals schema contract: every status value the code assigns is allowed by the CHECK", () => {
  const offenders = [];
  for (const w of allWrites) {
    for (const status of w.statusValues) {
      if (!allowedStatuses.includes(status)) {
        offenders.push(`${w.file}:${w.line} sets status '${status}', not in CHECK (${allowedStatuses.join(", ")})`);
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

test("organizer_ai_proposals schema contract: every column the code writes exists on the table", () => {
  const offenders = [];
  for (const w of allWrites) {
    for (const column of w.columns) {
      if (!schemaColumns.includes(column)) {
        offenders.push(`${w.file}:${w.line} writes column '${column}', not in migration_270's column list`);
      }
    }
  }
  assert.deepEqual(offenders, [], `columns missing from the table schema:\n${offenders.join("\n")}`);
});
