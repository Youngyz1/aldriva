/**
 * lib/ai/__tests__/kill-switch.test.cjs
 *
 * Commit 14a: getKillSwitchState's two-query (global is(null) + org eq())
 * design -- scopes, modes, precedence ("all" beats "writes"), fail-closed on
 * error/throw/non-array/malformed row, and assertWritesAllowed's message
 * mapping.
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
  adminThrows: false,
  globalResult: { data: [], error: null, throws: false },
  orgResult: { data: [], error: null, throws: false },
};

const recordedQueryCalls = [];

class FakeKillSwitchQuery {
  select() { return this; }
  is(column, value) {
    this._scope = "global";
    recordedQueryCalls.push({ method: "is", column, value });
    return this;
  }
  eq(column, value) {
    this._scope = "org";
    recordedQueryCalls.push({ method: "eq", column, value });
    return this;
  }
  then(resolve, reject) {
    const cfg = this._scope === "global" ? state.globalResult : state.orgResult;
    if (cfg.throws) return Promise.reject(new Error("rpc/network failure")).then(resolve, reject);
    return Promise.resolve({ data: cfg.data, error: cfg.error }).then(resolve, reject);
  }
}

class FakeProfilesQuery {
  select() { return this; }
  eq() { return this; }
  async maybeSingle() { return { data: null, error: null }; } // no stored locale -> falls through to 'en'
}

const stubs = {
  "@/lib/supabase-admin": {
    createSupabaseAdmin: () => {
      if (state.adminThrows) throw new Error("Supabase service role is not configured.");
      return {
        from: (table) => (table === "ai_kill_switches" ? new FakeKillSwitchQuery() : new FakeProfilesQuery()),
      };
    },
  },
};

const originalLoad = Module._load;
Module._load = function mockedLoad(request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return originalLoad.call(this, request, parent, isMain);
};

const { getKillSwitchState, assertWritesAllowed, AiWritesBlockedError } = require("@/lib/ai/kill-switch");
const { t } = require("@/lib/ai/messages");

function resetState() {
  state.adminThrows = false;
  state.globalResult = { data: [], error: null, throws: false };
  state.orgResult = { data: [], error: null, throws: false };
  recordedQueryCalls.length = 0;
}

// ── Scopes / modes / precedence ─────────────────────────────────────────────

test("no rows anywhere -> not blocked", async () => {
  resetState();
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: null });
});

test("global row, mode writes -> blocked writes", async () => {
  resetState();
  state.globalResult.data = [{ organizer_id: null, mode: "writes" }];
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "writes" });
});

test("global row, mode all -> blocked all", async () => {
  resetState();
  state.globalResult.data = [{ organizer_id: null, mode: "all" }];
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("org-specific row only, mode writes, applies to that org", async () => {
  resetState();
  state.orgResult.data = [{ organizer_id: "org-1", mode: "writes" }];
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "writes" });
});

test("org-specific row does not leak to a different organizer", async () => {
  resetState();
  // The org query itself is scoped by .eq("organizer_id", organizerId) in production code;
  // this models the query correctly returning nothing for a DIFFERENT org's lookup.
  state.orgResult.data = [];
  assert.deepEqual(await getKillSwitchState("org-2"), { blocked: null });
});

test("global writes + org all for this org -> all wins (all beats writes)", async () => {
  resetState();
  state.globalResult.data = [{ organizer_id: null, mode: "writes" }];
  state.orgResult.data = [{ organizer_id: "org-1", mode: "all" }];
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("global all + org writes for this org -> all still wins regardless of row order", async () => {
  resetState();
  state.globalResult.data = [{ organizer_id: null, mode: "all" }];
  state.orgResult.data = [{ organizer_id: "org-1", mode: "writes" }];
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

// ── Fail-closed: errors, throws, non-array, malformed rows ──────────────────

test("global query returns a Supabase error -> blocked all", async () => {
  resetState();
  state.globalResult.error = { message: "db error" };
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("org query returns a Supabase error -> blocked all", async () => {
  resetState();
  state.orgResult.error = { message: "db error" };
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("global query throws -> blocked all", async () => {
  resetState();
  state.globalResult.throws = true;
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("org query throws -> blocked all", async () => {
  resetState();
  state.orgResult.throws = true;
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("createSupabaseAdmin itself throws -> blocked all", async () => {
  resetState();
  state.adminThrows = true;
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("non-array data from the global query -> blocked all", async () => {
  resetState();
  state.globalResult.data = null;
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("non-array data from the org query -> blocked all", async () => {
  resetState();
  state.orgResult.data = { not: "an array" };
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("malformed row: global-query row with a non-null organizer_id -> blocked all, never skipped", async () => {
  resetState();
  // This row cannot legitimately come back from .is("organizer_id", null), so it is
  // treated as malformed -- the function must not silently skip it and fall through
  // to "not blocked" just because no row looked individually valid.
  state.globalResult.data = [{ organizer_id: "unexpected-org", mode: "writes" }];
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("malformed row: org-query row whose organizer_id does not match the queried org -> blocked all", async () => {
  resetState();
  state.orgResult.data = [{ organizer_id: "some-other-org", mode: "writes" }];
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("unknown mode value on an otherwise well-formed row -> blocked all, not ignored", async () => {
  resetState();
  state.globalResult.data = [{ organizer_id: null, mode: "pause-everything" }];
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

test("a bad row never lets a later valid row's lighter mode win", async () => {
  resetState();
  // Two global rows: a malformed one, and one that (if the bad one were merely
  // skipped) would otherwise resolve to the lighter "writes" outcome. The
  // function must return "all" here, proving the bad row is not filtered out.
  state.globalResult.data = [
    { organizer_id: "not-null", mode: "writes" },
    { organizer_id: null, mode: "writes" },
  ];
  assert.deepEqual(await getKillSwitchState("org-1"), { blocked: "all" });
});

// ── assertWritesAllowed: message mapping ────────────────────────────────────

test("assertWritesAllowed resolves (no throw) when not blocked", async () => {
  resetState();
  await assertWritesAllowed({ tenantId: "org-1", userId: "user-1" });
});

test("assertWritesAllowed throws AiWritesBlockedError with the writes-paused text for mode 'writes'", async () => {
  resetState();
  state.globalResult.data = [{ organizer_id: null, mode: "writes" }];
  await assert.rejects(
    assertWritesAllowed({ tenantId: "org-1", userId: "user-1" }),
    (err) => {
      assert.ok(err instanceof AiWritesBlockedError);
      assert.equal(err.mode, "writes");
      assert.equal(err.message, t("ai_writes_paused", "en"));
      return true;
    }
  );
});

test("assertWritesAllowed throws AiWritesBlockedError with the disabled text for mode 'all'", async () => {
  resetState();
  state.globalResult.data = [{ organizer_id: null, mode: "all" }];
  await assert.rejects(
    assertWritesAllowed({ tenantId: "org-1", userId: "user-1" }),
    (err) => {
      assert.ok(err instanceof AiWritesBlockedError);
      assert.equal(err.mode, "all");
      assert.equal(err.message, t("ai_disabled", "en"));
      return true;
    }
  );
});

test("assertWritesAllowed also throws the disabled text (not writes-paused) on a lookup error", async () => {
  resetState();
  state.globalResult.error = { message: "db error" };
  await assert.rejects(
    assertWritesAllowed({ tenantId: "org-1", userId: "user-1" }),
    (err) => {
      assert.ok(err instanceof AiWritesBlockedError);
      assert.equal(err.mode, "all");
      assert.equal(err.message, t("ai_disabled", "en"));
      return true;
    }
  );
});

// ── Null/undefined/non-object rows: fail closed, never throw ───────────────

for (const badRow of [null, undefined, "not-an-object", 42]) {
  test(`global query row ${JSON.stringify(badRow)} -> blocked all, no throw`, async () => {
    resetState();
    state.globalResult.data = [badRow];
    await assert.doesNotReject(async () => {
      const result = await getKillSwitchState("org-1");
      assert.deepEqual(result, { blocked: "all" });
    });
  });

  test(`org query row ${JSON.stringify(badRow)} -> blocked all, no throw`, async () => {
    resetState();
    state.orgResult.data = [badRow];
    await assert.doesNotReject(async () => {
      const result = await getKillSwitchState("org-1");
      assert.deepEqual(result, { blocked: "all" });
    });
  });
}

// ── Exact query arguments recorded for both queries ─────────────────────────

test("getKillSwitchState issues exactly two queries: is('organizer_id', null) then eq('organizer_id', organizerId)", async () => {
  resetState();
  await getKillSwitchState("org-xyz");
  assert.deepEqual(recordedQueryCalls, [
    { method: "is", column: "organizer_id", value: null },
    { method: "eq", column: "organizer_id", value: "org-xyz" },
  ]);
});
