/**
 * lib/ai/__tests__/ask-first-note-fix-action.test.cjs
 *
 * Gate 2 (15a-fix): confirms sendOrganizerMessageAction passes
 * ctx.conversationId through to runOrganizerAssistantTurn.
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
const engineModule = require("@/lib/ai/organizer-assistant-engine");
const killSwitchModule = require("@/lib/ai/kill-switch");
const rateLimitModule = require("@/lib/ai/ai-rate-limit");
const localeModule = require("@/lib/ai/locale");
const messagesModule = require("@/lib/ai/messages");

const originalGetCurrentUser = authModule.getCurrentUser;
const originalGetEntityRole = entityAuthModule.getEntityRole;
const originalCreateSupabaseAdmin = adminModule.createSupabaseAdmin;
const originalRun = engineModule.runOrganizerAssistantTurn;
const originalGetKillSwitchState = killSwitchModule.getKillSwitchState;
const originalIsGlobalWritesBlocked = killSwitchModule.isGlobalWritesBlocked;
const originalCheckChatRateLimit = rateLimitModule.checkChatRateLimit;
const originalCheckConfirmRateLimit = rateLimitModule.checkConfirmRateLimit;
const originalResolveAiLocale = localeModule.resolveAiLocale;
const originalT = messagesModule.t;

test.after(() => {
  authModule.getCurrentUser = originalGetCurrentUser;
  entityAuthModule.getEntityRole = originalGetEntityRole;
  adminModule.createSupabaseAdmin = originalCreateSupabaseAdmin;
  engineModule.runOrganizerAssistantTurn = originalRun;
  killSwitchModule.getKillSwitchState = originalGetKillSwitchState;
  killSwitchModule.isGlobalWritesBlocked = originalIsGlobalWritesBlocked;
  rateLimitModule.checkChatRateLimit = originalCheckChatRateLimit;
  rateLimitModule.checkConfirmRateLimit = originalCheckConfirmRateLimit;
  localeModule.resolveAiLocale = originalResolveAiLocale;
  messagesModule.t = originalT;
});

function makeAdmin() {
  const inserts = [];
  class QB {
    constructor(table) { this.table = table; this._filters = {}; this._order = null; this._limit = null; }
    select() { return this; }
    eq(col, val) { this._filters[col] = val; return this; }
    order() { return this; }
    limit() { return this; }
    insert(payload) {
      inserts.push({ table: this.table, payload });
      this._inserted = Array.isArray(payload) ? payload[0] : payload;
      return this;
    }
    single() {
      if (this.table === "conversations") {
        return Promise.resolve({ data: { id: "conv-1" }, error: null });
      }
      return Promise.resolve({ data: this._inserted ? { id: "msg-1", ...this._inserted } : null, error: null });
    }
    maybeSingle() {
      if (this.table === "conversations") {
        return Promise.resolve({ data: { id: this._filters.id || "conv-1" }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    }
    then(resolve, reject) {
      if (this.table === "messages") {
        return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
  }
  return { from: (table) => new QB(table), _inserts: inserts };
}

test("sendOrganizerMessageAction passes ctx.conversationId to runOrganizerAssistantTurn", async () => {
  const admin = makeAdmin();
  let capturedCtx = null;

  authModule.getCurrentUser = async () => ({ id: "user-1" });
  entityAuthModule.getEntityRole = async () => "owner";
  adminModule.createSupabaseAdmin = () => admin;
  killSwitchModule.getKillSwitchState = async () => ({ blocked: false });
  killSwitchModule.isGlobalWritesBlocked = async () => false;
  rateLimitModule.checkChatRateLimit = async () => ({ allowed: true });
  rateLimitModule.checkConfirmRateLimit = async () => ({ allowed: true });
  localeModule.resolveAiLocale = async () => "en";
  messagesModule.t = (key) => key;
  engineModule.runOrganizerAssistantTurn = async (_text, _history, ctx) => {
    capturedCtx = ctx;
    return { text: "ok", proposal: null, toolStepsCount: 0 };
  };

  // Clear module cache for action so it picks up our mocks where needed
  const actionPath = path.join(ROOT, "lib", "actions", "organizer-ai.ts");
  delete require.cache[require.resolve(actionPath)];
  const { sendOrganizerMessageAction } = require(actionPath);

  const result = await sendOrganizerMessageAction("org-1", "hello there", "conv-existing");

  assert.equal(result.ok, true);
  assert.ok(capturedCtx, "runOrganizerAssistantTurn must be called");
  assert.equal(capturedCtx.conversationId, "conv-existing");
  assert.equal(capturedCtx.tenantId, "org-1");
  assert.equal(capturedCtx.userId, "user-1");
  assert.equal(capturedCtx.role, "owner");
});