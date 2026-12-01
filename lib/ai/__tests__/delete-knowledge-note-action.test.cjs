/**
 * lib/ai/__tests__/delete-knowledge-note-action.test.cjs
 *
 * Batch A, item 3: deleteKnowledgeNoteAction (lib/actions/organizer-knowledge.ts)
 * had no test coverage at all before this file (confirmed: only
 * getKnowledgeDataAction/createKnowledgeNoteAction/updateKnowledgeNoteAction
 * are imported in organizer-ai-round1.test.cjs's knowledge section).
 *
 * Covers:
 *   A. Role check: exactly ENTITY_ROLES_MANAGE (owner/admin/manager) may
 *      delete; every other role is denied before any database call.
 *   B. Tenant scoping: the delete query is always filtered by BOTH the
 *      note id AND the caller's own tenant id -- a note can never be
 *      deleted by passing its id alone against a different tenant.
 *   C. Audit row: a real logToolInvocation call (not mocked away) writes
 *      to ai_tool_invocations on both the success and the error path,
 *      with the fields deleteKnowledgeNoteAction actually passes.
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

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock-test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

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

const authModule = require("@/lib/auth");
const entityAuthModule = require("@/lib/entity-auth");
const adminModule = require("@/lib/supabase-admin");
const { ENTITY_ROLES_ALL, ENTITY_ROLES_MANAGE } = require("@/lib/entity-auth");

const originalGetCurrentUser = authModule.getCurrentUser;
const originalGetEntityRole = entityAuthModule.getEntityRole;
const originalCreateSupabaseAdmin = adminModule.createSupabaseAdmin;

test.after(() => {
  authModule.getCurrentUser = originalGetCurrentUser;
  entityAuthModule.getEntityRole = originalGetEntityRole;
  adminModule.createSupabaseAdmin = originalCreateSupabaseAdmin;
});

let auditInserts = [];
let mockDeleteError = null;
let lastDeleteFilters = null;
let deleteCalled = false;

class FakeQueryBuilder {
  constructor(table) {
    this.table = table;
    this._filters = {};
  }
  select() { return this; }
  delete() {
    if (this.table === "organizer_ai_knowledge_notes") deleteCalled = true;
    this._isDelete = true;
    return this;
  }
  eq(col, val) {
    this._filters[col] = val;
    if (this.table === "organizer_ai_knowledge_notes" && this._isDelete) {
      lastDeleteFilters = { ...this._filters };
    }
    return this;
  }
  insert(payload) {
    if (this.table === "ai_tool_invocations") auditInserts.push(payload);
    this._inserted = payload;
    return this;
  }
  then(resolve, reject) {
    if (this.table === "organizer_ai_knowledge_notes" && this._isDelete) {
      return Promise.resolve({ error: mockDeleteError }).then(resolve, reject);
    }
    return Promise.resolve({ data: null, error: null }).then(resolve, reject);
  }
}

function resetState() {
  auditInserts = [];
  mockDeleteError = null;
  lastDeleteFilters = null;
  deleteCalled = false;
  adminModule.createSupabaseAdmin = () => ({ from: (table) => new FakeQueryBuilder(table) });
}

function freshDeleteKnowledgeNoteAction() {
  const actionPath = path.join(ROOT, "lib", "actions", "organizer-knowledge.ts");
  delete require.cache[require.resolve(actionPath)];
  return require(actionPath).deleteKnowledgeNoteAction;
}

const TENANT_ID = "77777777-7777-7777-7777-777777777777";
const NOTE_ID = "note-abc-123";

// ── A. Role check ────────────────────────────────────────────────────────

test("deleteKnowledgeNoteAction: unauthenticated user is denied, no database call", async () => {
  resetState();
  authModule.getCurrentUser = async () => null;
  entityAuthModule.getEntityRole = async () => "owner";

  const deleteKnowledgeNoteAction = freshDeleteKnowledgeNoteAction();
  const result = await deleteKnowledgeNoteAction(TENANT_ID, NOTE_ID);

  assert.equal(result.ok, false);
  assert.equal(result.error, "Authentication required.");
  assert.equal(deleteCalled, false);
  assert.equal(auditInserts.length, 0);
});

test("deleteKnowledgeNoteAction: exactly ENTITY_ROLES_MANAGE (owner/admin/manager) may delete; every other role is denied before any database call", async () => {
  for (const role of ENTITY_ROLES_ALL) {
    resetState();
    authModule.getCurrentUser = async () => ({ id: "user-1" });
    entityAuthModule.getEntityRole = async () => role;

    const deleteKnowledgeNoteAction = freshDeleteKnowledgeNoteAction();
    const result = await deleteKnowledgeNoteAction(TENANT_ID, NOTE_ID);

    if (ENTITY_ROLES_MANAGE.includes(role)) {
      assert.equal(result.ok, true, `role "${role}" must be allowed to delete`);
      assert.equal(deleteCalled, true, `role "${role}" must reach the delete call`);
    } else {
      assert.equal(result.ok, false, `role "${role}" must be denied`);
      assert.equal(
        result.error,
        "Access denied: only owners, admins, and managers can delete knowledge notes."
      );
      assert.equal(deleteCalled, false, `role "${role}" must never reach the delete call`);
      assert.equal(auditInserts.length, 0, `role "${role}" denial must not write an audit row`);
    }
  }
});

test("deleteKnowledgeNoteAction: no role on the organization (null) is denied, no database call", async () => {
  resetState();
  authModule.getCurrentUser = async () => ({ id: "user-1" });
  entityAuthModule.getEntityRole = async () => null;

  const deleteKnowledgeNoteAction = freshDeleteKnowledgeNoteAction();
  const result = await deleteKnowledgeNoteAction(TENANT_ID, NOTE_ID);

  assert.equal(result.ok, false);
  assert.match(result.error, /Access denied/);
  assert.equal(deleteCalled, false);
});

// ── B. Tenant scoping ────────────────────────────────────────────────────

test("deleteKnowledgeNoteAction: the delete query is filtered by BOTH the note id and the caller's own tenant id", async () => {
  resetState();
  authModule.getCurrentUser = async () => ({ id: "user-1" });
  entityAuthModule.getEntityRole = async () => "manager";

  const deleteKnowledgeNoteAction = freshDeleteKnowledgeNoteAction();
  await deleteKnowledgeNoteAction(TENANT_ID, NOTE_ID);

  assert.deepEqual(lastDeleteFilters, { id: NOTE_ID, tenant_id: TENANT_ID });
});

test("deleteKnowledgeNoteAction: a different tenant id scopes the query to that tenant, never a forged/other tenant", async () => {
  resetState();
  authModule.getCurrentUser = async () => ({ id: "user-1" });
  entityAuthModule.getEntityRole = async () => "owner";

  const otherTenantId = "88888888-8888-8888-8888-888888888888";
  const deleteKnowledgeNoteAction = freshDeleteKnowledgeNoteAction();
  await deleteKnowledgeNoteAction(otherTenantId, NOTE_ID);

  assert.deepEqual(lastDeleteFilters, { id: NOTE_ID, tenant_id: otherTenantId });
  assert.notEqual(lastDeleteFilters.tenant_id, TENANT_ID);
});

// ── C. Audit row (real logToolInvocation, not mocked away) ─────────────

test("deleteKnowledgeNoteAction: success writes exactly one audit row with the real fields passed to logToolInvocation", async () => {
  resetState();
  authModule.getCurrentUser = async () => ({ id: "user-42" });
  entityAuthModule.getEntityRole = async () => "admin";

  const deleteKnowledgeNoteAction = freshDeleteKnowledgeNoteAction();
  const result = await deleteKnowledgeNoteAction(TENANT_ID, NOTE_ID);

  assert.equal(result.ok, true);
  assert.equal(auditInserts.length, 1);
  const row = auditInserts[0];
  assert.equal(row.tenant_id, TENANT_ID);
  assert.equal(row.tool_name, "deleteKnowledgeNote");
  assert.equal(row.authorization_decision, "allowed");
  assert.equal(row.result_classification, "success");
  assert.equal(row.rows_affected, 1);
  assert.equal(row.error, null);
  assert.equal(row.arguments_safe.noteId, NOTE_ID);
});

test("deleteKnowledgeNoteAction: a database error on delete still writes an audit row, classified as an error, and the raw message surfaces in the returned error text", async () => {
  resetState();
  authModule.getCurrentUser = async () => ({ id: "user-42" });
  entityAuthModule.getEntityRole = async () => "owner";
  mockDeleteError = { message: "connection reset" };

  const deleteKnowledgeNoteAction = freshDeleteKnowledgeNoteAction();
  const result = await deleteKnowledgeNoteAction(TENANT_ID, NOTE_ID);

  assert.equal(result.ok, false);
  assert.match(result.error, /connection reset/);
  assert.equal(auditInserts.length, 1);
  const row = auditInserts[0];
  assert.equal(row.tool_name, "deleteKnowledgeNote");
  assert.equal(row.authorization_decision, "allowed");
  assert.equal(row.result_classification, "error");
  assert.equal(row.rows_affected, 0);
  assert.match(row.error, /connection reset/);
});
