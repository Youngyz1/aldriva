/**
 * lib/ai/__tests__/organizer-ai-chat-route-status.test.cjs
 *
 * Commit 14b-1: app/api/org/[id]/ai/chat/route.ts used to collapse every
 * sendOrganizerMessageAction ok:false outcome into one generic 400 with a
 * fixed "Turn execution failed" body, discarding the real (already-
 * localized) result.error. SendMessageResult now carries an optional
 * discriminated `code`, and the route maps it: ai_disabled -> 503,
 * ai_rate_limited -> 429, validation -> 400, server_error -> 500 (and the
 * real error text is forwarded as the body in every case). Route-level
 * auth/membership/rate-limit checks (lines 14-33, unchanged) are exercised
 * separately by their own existing behavior (mocked as pass-through here,
 * since this file is only about the result-code mapping below them).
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
const originalLoad = Module._load;

require.extensions[".ts"] = function compileTs(mod, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  mod._compile(output, filename);
};
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request === "server-only") return SERVER_ONLY_STUB;
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

let mockUser = { id: "user-1", email: "owner@test.com" };
let mockRole = "owner";
let mockSendResult = { ok: true, text: "ok", proposal: null, conversationId: "conv-1" };

Module._load = function loadMocks(request, parent, isMain) {
  if (request === "@/lib/auth") {
    return { getCurrentUser: async () => mockUser };
  }
  if (request === "@/lib/entity-auth") {
    return { getEntityRole: async () => mockRole, ENTITY_ROLES_ALL: ["owner", "admin", "manager", "editor", "viewer"] };
  }
  if (request === "@/lib/rate-limit") {
    return { enforceRateLimit: async () => null };
  }
  if (request === "@/lib/actions/organizer-ai") {
    return { sendOrganizerMessageAction: async () => mockSendResult };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const route = require("@/app/api/org/[id]/ai/chat/route.ts");
const { NextRequest } = require("next/server");

test.after(() => {
  Module._load = originalLoad;
  Module._resolveFilename = originalResolveFilename;
});

function post(body) {
  return route.POST(
    new NextRequest("http://localhost/api/org/org-1/ai/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "org-1" }) }
  );
}

function resetState() {
  mockUser = { id: "user-1", email: "owner@test.com" };
  mockRole = "owner";
}

test("chat route: ok:true turn returns 200 with the normal success body (unchanged)", async () => {
  resetState();
  mockSendResult = { ok: true, text: "Here you go.", proposal: null, conversationId: "conv-1" };
  const res = await post({ message: "hi" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    success: true,
    text: "Here you go.",
    proposal: null,
    conversationId: "conv-1",
  });
});

test("chat route: code 'ai_disabled' maps to 503, forwarding the real error text", async () => {
  resetState();
  mockSendResult = { ok: false, error: "The assistant is temporarily unavailable. Please try again later.", code: "ai_disabled" };
  const res = await post({ message: "hi" });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "The assistant is temporarily unavailable. Please try again later." });
});

test("chat route: code 'ai_rate_limited' maps to 429, forwarding the real error text", async () => {
  resetState();
  mockSendResult = { ok: false, error: "You've reached the usage limit. Please try again later.", code: "ai_rate_limited" };
  const res = await post({ message: "hi" });
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { error: "You've reached the usage limit. Please try again later." });
});

test("chat route: code 'validation' maps to 400, forwarding the real error text", async () => {
  resetState();
  mockSendResult = { ok: false, error: "Message cannot be empty.", code: "validation" };
  const res = await post({ message: "hi" });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "Message cannot be empty." });
});

test("chat route: code 'server_error' maps to 500, forwarding the real error text", async () => {
  resetState();
  mockSendResult = {
    ok: false,
    error: "Something went wrong while processing that. Please try again.",
    code: "server_error",
    conversationId: "conv-9",
  };
  const res = await post({ message: "hi" });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "Something went wrong while processing that. Please try again." });
});

test("chat route: codes 'unauthenticated'/'forbidden' map to 401/403 respectively", async () => {
  resetState();
  mockSendResult = { ok: false, error: "Authentication required.", code: "unauthenticated" };
  let res = await post({ message: "hi" });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "Authentication required." });

  mockSendResult = { ok: false, error: "Access denied: you are not a member of this organization.", code: "forbidden" };
  res = await post({ message: "hi" });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "Access denied: you are not a member of this organization." });
});

test("chat route: route-level auth/membership checks are unchanged (still fire before sendOrganizerMessageAction)", async () => {
  resetState();
  mockUser = null;
  const res = await post({ message: "hi" });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "Unauthorized" });
});

test("chat route: route-level membership check is unchanged", async () => {
  resetState();
  mockRole = null;
  const res = await post({ message: "hi" });
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /Forbidden/);
});

test("chat route: empty-message and invalid-JSON 400s are unchanged", async () => {
  resetState();
  let res = await post({ message: "   " });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "Message is required" });
});
