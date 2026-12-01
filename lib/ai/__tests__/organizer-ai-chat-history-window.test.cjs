/**
 * lib/ai/__tests__/organizer-ai-chat-history-window.test.cjs
 *
 * Commit 14b-1: sendOrganizerMessageAction's conversation-history fetch
 * (lib/actions/organizer-ai.ts) must pass the engine the MOST RECENT 10
 * messages of a conversation, in chronological order -- not the OLDEST 10
 * forever, which is what `.order("created_at", { ascending: true
 * }).limit(10)` actually returns once a conversation grows past 10 total
 * messages (Postgres sorts the whole conversation oldest-first, then
 * returns the first 10 rows of that sort -- i.e. messages #1-#10, no
 * matter how many turns have happened since).
 *
 * This is the root cause investigated under "a 'hi' message returned the
 * previous recent-orders answer": with more than 10 messages stored, the
 * `history` array the engine receives (and in turn uses to derive
 * lastOwnerMessage and build the model's own message list) is permanently
 * anchored to the conversation's FIRST exchange, regardless of what the
 * owner is actually talking about now.
 *
 * Uses its own order/limit-AWARE FakeQueryBuilder for the "messages" table
 * (unlike every other existing test file's no-op order()/limit() stubs),
 * seeded with 15 messages, so the fix is actually exercised rather than
 * silently no-op'd by a mock that ignores ordering.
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

authModule.getCurrentUser = async () => ({ id: "user-1", email: "owner@test.com" });
entityAuthModule.getEntityRole = async () => "owner";

const CONVERSATION_ID = "conv-history-window-1";
const SHORT_CONVERSATION_ID = "conv-history-window-short";
const ORG_ID = "33333333-3333-3333-3333-333333333333";

// 15 messages, oldest (msg-1) to newest (msg-15), alternating sender, for the
// long conversation; 7 messages for the short one. Both coexist in the same
// mock table, filtered by conversation_id, exactly like real rows.
const mockMessageRows = [
  ...Array.from({ length: 15 }, (_, i) => ({
    conversation_id: CONVERSATION_ID,
    sender_type: i % 2 === 0 ? "organizer" : "ai",
    content: `msg-${i + 1}`,
    created_at: new Date(Date.UTC(2024, 0, 1, 0, 0, i + 1)).toISOString(),
  })),
  ...Array.from({ length: 7 }, (_, i) => ({
    conversation_id: SHORT_CONVERSATION_ID,
    sender_type: i % 2 === 0 ? "organizer" : "ai",
    content: `short-${i + 1}`,
    created_at: new Date(Date.UTC(2024, 0, 2, 0, 0, i + 1)).toISOString(),
  })),
];

const dbCalls = [];

class FakeQueryBuilder {
  constructor(table) {
    this.table = table;
    this.filters = {};
    this._order = null;
    this._limit = null;
    this._insertPayload = null;
  }
  select() { return this; }
  eq(col, val) { this.filters[col] = val; return this; }
  is(col, val) { this.filters[col] = val; return this; }
  order(col, opts) { this._order = { col, ascending: Boolean(opts?.ascending) }; return this; }
  limit(n) { this._limit = n; return this; }
  insert(payload) {
    dbCalls.push({ action: "insert", table: this.table, payload });
    this._insertPayload = payload;
    return this;
  }
  then(resolve, reject) {
    if (this.table === "ai_kill_switches") {
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
    if (this.table === "messages") {
      if (this._insertPayload) {
        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      }
      let rows = mockMessageRows.filter(
        (m) => !this.filters.conversation_id || m.conversation_id === this.filters.conversation_id
      );
      rows = rows.slice();
      if (this._order) {
        rows.sort((a, b) => {
          const d = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
          return this._order.ascending ? d : -d;
        });
      }
      if (typeof this._limit === "number") {
        rows = rows.slice(0, this._limit);
      }
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    }
    return Promise.resolve({ data: null, error: null }).then(resolve, reject);
  }
}

const fakeAdmin = {
  from: (table) => new FakeQueryBuilder(table),
  rpc: (fnName) => {
    if (fnName === "check_ai_dual_rate_limit") {
      return Promise.resolve({ data: { allowed: true, user_count: 1, org_count: 1 }, error: null });
    }
    return Promise.resolve({ data: null, error: { message: `unmocked rpc: ${fnName}` } });
  },
};
adminModule.createSupabaseAdmin = () => fakeAdmin;

const engineModule = require("@/lib/ai/organizer-assistant-engine");
const originalRunOrganizerAssistantTurn = engineModule.runOrganizerAssistantTurn;
let capturedHistory = null;
engineModule.runOrganizerAssistantTurn = async (userPrompt, history) => {
  capturedHistory = history;
  return { text: "ok", proposal: null, toolStepsCount: 1 };
};

const { sendOrganizerMessageAction } = require("@/lib/actions/organizer-ai");

test.after(() => {
  engineModule.runOrganizerAssistantTurn = originalRunOrganizerAssistantTurn;
});

test("sendOrganizerMessageAction: history passed to the engine is the most recent 10 messages, in chronological order -- not the oldest 10", async () => {
  dbCalls.length = 0;
  capturedHistory = null;

  await sendOrganizerMessageAction(ORG_ID, "hi", CONVERSATION_ID);

  assert.ok(capturedHistory, "the engine must have been called with a history array");
  assert.equal(capturedHistory.length, 10, "history must be capped at 10 messages");

  const contents = capturedHistory.map((m) => m.content);
  assert.deepEqual(
    contents,
    ["msg-6", "msg-7", "msg-8", "msg-9", "msg-10", "msg-11", "msg-12", "msg-13", "msg-14", "msg-15"],
    "must be the 10 MOST RECENT messages (msg-6..msg-15), in chronological order -- " +
      "not the 10 oldest (msg-1..msg-10)"
  );

  // Role mapping is preserved: organizer -> user, anything else -> assistant.
  assert.equal(capturedHistory[0].role, mockMessageRows[5].sender_type === "organizer" ? "user" : "assistant");
  assert.equal(capturedHistory[capturedHistory.length - 1].content, "msg-15");
});

test("sendOrganizerMessageAction: a conversation with 10 or fewer messages is unaffected (whole history, chronological)", async () => {
  dbCalls.length = 0;
  capturedHistory = null;

  await sendOrganizerMessageAction(ORG_ID, "hi", SHORT_CONVERSATION_ID);

  assert.ok(capturedHistory);
  assert.deepEqual(
    capturedHistory.map((m) => m.content),
    ["short-1", "short-2", "short-3", "short-4", "short-5", "short-6", "short-7"]
  );
});
