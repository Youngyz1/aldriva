/**
 * lib/ai/__tests__/ai-rate-limit.test.cjs
 *
 * Commit 14a: checkAiDualRateLimit's three outcomes (allowed/limited/
 * unavailable) and the chat/confirm bucket-key wrappers. Fail-closed only:
 * "allowed" requires data.allowed === true EXACTLY -- never a truthy check,
 * never the fail-open contract lib/rate-limit.ts's checkRateLimit uses.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../..");

require.extensions[".ts"] = function compileTs(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const state = {
  rpcCalls: [],
  response: { data: { allowed: true }, error: null },
  throws: false,
};

const stubs = {
  "@/lib/supabase-admin": {
    createSupabaseAdmin: () => ({
      rpc: async (fnName, args) => {
        state.rpcCalls.push({ fnName, args });
        if (state.throws) throw new Error("network failure");
        return state.response;
      },
    }),
  },
};

const originalLoad = Module._load;
Module._load = function mockedLoad(request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return originalLoad.call(this, request, parent, isMain);
};

const {
  checkAiDualRateLimit,
  checkChatRateLimit,
  checkConfirmRateLimit,
  rateLimitMessageKey,
  canonicalizeId,
  AI_RATE_LIMITS,
} = require("@/lib/ai/ai-rate-limit");

function resetState() {
  state.rpcCalls = [];
  state.response = { data: { allowed: true }, error: null };
  state.throws = false;
}

const PARAMS = {
  userBucketKey: "chat_user:u1",
  userLimit: 20,
  userWindowSeconds: 60,
  orgBucketKey: "chat_org:o1",
  orgLimit: 200,
  orgWindowSeconds: 86400,
};

// ── Three outcomes ───────────────────────────────────────────────────────────

test("allowed requires data.allowed === true exactly", async () => {
  resetState();
  state.response = { data: { allowed: true }, error: null };
  assert.equal(await checkAiDualRateLimit(PARAMS), "allowed");
});

test("data.allowed === false -> limited (a real, counted denial)", async () => {
  resetState();
  state.response = { data: { allowed: false }, error: null };
  assert.equal(await checkAiDualRateLimit(PARAMS), "limited");
});

test("a Supabase error -> unavailable, never allowed", async () => {
  resetState();
  state.response = { data: null, error: { message: "db error" } };
  assert.equal(await checkAiDualRateLimit(PARAMS), "unavailable");
});

test("a thrown exception -> unavailable, never allowed", async () => {
  resetState();
  state.throws = true;
  assert.equal(await checkAiDualRateLimit(PARAMS), "unavailable");
});

test("malformed response (allowed is a string, not boolean) -> unavailable, not a truthy pass", async () => {
  resetState();
  state.response = { data: { allowed: "true" }, error: null };
  assert.equal(await checkAiDualRateLimit(PARAMS), "unavailable");
});

test("null data -> unavailable", async () => {
  resetState();
  state.response = { data: null, error: null };
  assert.equal(await checkAiDualRateLimit(PARAMS), "unavailable");
});

test("array data (wrong shape for this jsonb-object RPC) -> unavailable", async () => {
  resetState();
  state.response = { data: [{ allowed: true }], error: null };
  assert.equal(await checkAiDualRateLimit(PARAMS), "unavailable");
});

// ── Bucket-key construction and limits (defined once) ────────────────────────

test("checkChatRateLimit calls the RPC with the chat bucket keys/limits", async () => {
  resetState();
  await checkChatRateLimit("user-1", "org-1");
  assert.equal(state.rpcCalls.length, 1);
  assert.equal(state.rpcCalls[0].fnName, "check_ai_dual_rate_limit");
  assert.deepEqual(state.rpcCalls[0].args, {
    p_user_bucket_key: "chat_user:user-1",
    p_user_limit: AI_RATE_LIMITS.chat.user.limit,
    p_user_window_seconds: AI_RATE_LIMITS.chat.user.windowSeconds,
    p_org_bucket_key: "chat_org:org-1",
    p_org_limit: AI_RATE_LIMITS.chat.org.limit,
    p_org_window_seconds: AI_RATE_LIMITS.chat.org.windowSeconds,
  });
  assert.equal(AI_RATE_LIMITS.chat.user.limit, 20);
  assert.equal(AI_RATE_LIMITS.chat.user.windowSeconds, 60);
  assert.equal(AI_RATE_LIMITS.chat.org.limit, 200);
  assert.equal(AI_RATE_LIMITS.chat.org.windowSeconds, 86400);
});

test("checkConfirmRateLimit calls the RPC with the confirm bucket keys/limits, separate from chat's", async () => {
  resetState();
  await checkConfirmRateLimit("user-1", "org-1");
  assert.equal(state.rpcCalls[0].args.p_user_bucket_key, "confirm_user:user-1");
  assert.equal(state.rpcCalls[0].args.p_org_bucket_key, "confirm_org:org-1");
  assert.equal(AI_RATE_LIMITS.confirm.user.limit, 10);
  assert.equal(AI_RATE_LIMITS.confirm.user.windowSeconds, 60);
  assert.equal(AI_RATE_LIMITS.confirm.org.limit, 100);
  assert.equal(AI_RATE_LIMITS.confirm.org.windowSeconds, 86400);
});

test("chat and confirm bucket keys never collide for the same user/org", async () => {
  resetState();
  await checkChatRateLimit("user-1", "org-1");
  await checkConfirmRateLimit("user-1", "org-1");
  const [chatCall, confirmCall] = state.rpcCalls;
  assert.notEqual(chatCall.args.p_user_bucket_key, confirmCall.args.p_user_bucket_key);
  assert.notEqual(chatCall.args.p_org_bucket_key, confirmCall.args.p_org_bucket_key);
});

// ── Message-key mapping ──────────────────────────────────────────────────────

test("rateLimitMessageKey maps limited/unavailable/allowed correctly", () => {
  assert.equal(rateLimitMessageKey("limited"), "ai_rate_limited");
  assert.equal(rateLimitMessageKey("unavailable"), "ai_disabled");
  assert.equal(rateLimitMessageKey("allowed"), null);
});

// ── ID canonicalization: equivalent spellings must collapse to one bucket ──

test("canonicalizeId: a UUID's uppercase, braced, and bare forms all canonicalize identically", () => {
  const bare = "a1b2c3d4-e5f6-4890-9abc-ef1234567890";
  const upper = "A1B2C3D4-E5F6-4890-9ABC-EF1234567890";
  const braced = "{a1b2c3d4-e5f6-4890-9abc-ef1234567890}";
  const expected = "a1b2c3d4e5f648909abcef1234567890";
  assert.equal(canonicalizeId(bare), expected);
  assert.equal(canonicalizeId(upper), expected);
  assert.equal(canonicalizeId(braced), expected);
  assert.equal(expected.length, 32);
});

test("canonicalizeId: a non-UUID id falls back to the lowercased original, hyphens intact", () => {
  assert.equal(canonicalizeId("User-123"), "user-123");
  assert.equal(canonicalizeId("USER_ABC"), "user_abc");
});

test("checkChatRateLimit: uppercase, unhyphenated, braced, and canonical UUID spellings all produce the identical bucket key", async () => {
  const spellings = [
    "A1B2C3D4-E5F6-4890-9ABC-EF1234567890",
    "a1b2c3d4e5f648909abcef1234567890",
    "{a1b2c3d4-e5f6-4890-9abc-ef1234567890}",
    "a1b2c3d4-e5f6-4890-9abc-ef1234567890",
  ];
  const keysSeen = new Set();
  for (const spelling of spellings) {
    resetState();
    await checkChatRateLimit(spelling, spelling);
    keysSeen.add(state.rpcCalls[0].args.p_user_bucket_key);
    keysSeen.add(state.rpcCalls[0].args.p_org_bucket_key);
  }
  assert.equal(keysSeen.size, 2, `expected exactly one user key and one org key across all spellings, got: ${[...keysSeen]}`);
});

test("checkConfirmRateLimit: uppercase, unhyphenated, braced, and canonical UUID spellings all produce the identical bucket key", async () => {
  const spellings = [
    "B2C3D4E5-F6A7-4901-8ABC-FF2345678901",
    "b2c3d4e5f6a749018abcff2345678901",
    "{b2c3d4e5-f6a7-4901-8abc-ff2345678901}",
    "b2c3d4e5-f6a7-4901-8abc-ff2345678901",
  ];
  const keysSeen = new Set();
  for (const spelling of spellings) {
    resetState();
    await checkConfirmRateLimit(spelling, spelling);
    keysSeen.add(state.rpcCalls[0].args.p_user_bucket_key);
    keysSeen.add(state.rpcCalls[0].args.p_org_bucket_key);
  }
  assert.equal(keysSeen.size, 2, `expected exactly one user key and one org key across all spellings, got: ${[...keysSeen]}`);
});
