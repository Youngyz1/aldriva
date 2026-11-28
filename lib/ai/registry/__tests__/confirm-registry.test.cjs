/**
 * lib/ai/registry/__tests__/confirm-registry.test.cjs
 *
 * Commit 6: confirmActionProposalAction (lib/actions/organizer-ai.ts) now dispatches
 * save_knowledge_note through the registry (ACTION_REGISTRY lookup -> minimumRole
 * re-check -> resolveFields re-validation -> executeSaveKnowledgeNote), instead of
 * reading proposal.parameters straight into an insert. Every other action_type still
 * falls through to the original if/else chain, byte-for-byte unchanged.
 *
 * Mocking convention: a self-contained, scoped-down version of the same in-memory
 * fake-admin-client + fake-auth pattern lib/ai/__tests__/organizer-ai-round1.test.cjs
 * uses for its confirmActionProposalAction coverage (same TS/@-alias/server-only test
 * loader, same "mutate a shared mock row synchronously inside a thenable .then()" trick
 * for modeling the atomic pending->executing claim honestly under Promise.all races).
 * It is NOT the same object/state as that file's fakeAdmin — a smaller, independent
 * builder scoped to exactly the tables this function touches for save_knowledge_note
 * and the promo_code_create fallthrough proof (case 15), so this file owns its own
 * fixtures and never fights round1's global mutable state.
 *
 * lib/ai/__tests__/organizer-ai-round1.test.cjs already covers (and must keep passing
 * unchanged except the one approved assertion-text update — see commit 6b report):
 * promo_code_create / price_change / store_hours_update confirm behavior and audit
 * logging. That file's generic-fallback assertion at (originally) line 3379 now expects
 * "That didn't go through. Please ask me again and I'll prepare a fresh proposal."
 * instead of "Execution failed." — same shared catch-all path this file's case 12 also
 * exercises.
 *
 * Commit 6b: the registryDef lookup + minimumRole re-check (case 14) now run BEFORE the
 * terminal-state check, expiry check, and atomic claim (lib/actions/organizer-ai.ts) --
 * a denial never claims the row, which stays 'pending', not 'failed'.
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../../../..");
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

// ── Mutable mock state, reset per test via resetState() ────────────────────

let mockCurrentUser = { id: "user-123", email: "owner@test.com" };
let mockUserRole = "manager";
let proposalRow = null;
let notesTable = [];
let promoCodesTable = [];
let claimUpdateError = null;
let noteInsertError = null;
const dbCalls = [];

authModule.getCurrentUser = async () => mockCurrentUser;
entityAuthModule.getEntityRole = async () => mockUserRole;

function resetState() {
  dbCalls.length = 0;
  proposalRow = null;
  notesTable = [];
  promoCodesTable = [];
  claimUpdateError = null;
  noteInsertError = null;
  mockUserRole = "manager";
  mockCurrentUser = { id: "user-123", email: "owner@test.com" };
}

class FakeQueryBuilder {
  constructor(table) {
    this.table = table;
    this.filters = {};
    this.updatePayload = null;
    this.insertPayload = null;
  }
  insert(payload) {
    this.insertPayload = payload;
    dbCalls.push({ action: "insert", table: this.table, payload });
    if (this.table === "organizer_ai_knowledge_notes") {
      if (noteInsertError) {
        this._insertError = noteInsertError;
      } else {
        this._insertedRow = { id: `note-${notesTable.length + 1}`, ...payload };
        notesTable.push(this._insertedRow);
      }
    }
    if (this.table === "promo_codes") {
      this._insertedRow = { id: `promo-${promoCodesTable.length + 1}`, code: payload.code };
      promoCodesTable.push(this._insertedRow);
    }
    return this;
  }
  update(payload) {
    this.updatePayload = payload;
    // Pushed by reference: production code chains .eq() AFTER .update(), so filters
    // populate after this call returns but before dbCalls is ever inspected.
    dbCalls.push({ action: "update", table: this.table, payload, filters: this.filters });
    return this;
  }
  select() {
    return this;
  }
  eq(column, value) {
    this.filters[column] = value;
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  single() {
    if (this.table === "organizer_ai_knowledge_notes") {
      if (this._insertError) {
        return Promise.resolve({ data: null, error: { message: this._insertError } });
      }
      return Promise.resolve({ data: this._insertedRow || null, error: null });
    }
    if (this.table === "promo_codes") {
      return Promise.resolve({ data: this._insertedRow || null, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  }
  maybeSingle() {
    if (this.table === "organizer_ai_proposals") {
      if (!proposalRow) return Promise.resolve({ data: null, error: null });
      if (this.filters.id && this.filters.id !== proposalRow.id) {
        return Promise.resolve({ data: null, error: null });
      }
      if (this.filters.tenant_id && this.filters.tenant_id !== proposalRow.tenant_id) {
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({ data: proposalRow, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  }
  // Models the real Postgres `UPDATE ... WHERE id = ? AND status = ? RETURNING id` /
  // plain awaited-update behavior: the check-and-mutate below runs synchronously the
  // moment production code reaches `await ...then()` for this call, which is exactly
  // what makes the atomic pending->executing claim race-safe under Promise.all here —
  // same trick lib/ai/__tests__/organizer-ai-round1.test.cjs's FakeQueryBuilder uses.
  then(resolve, reject) {
    if (this.table === "organizer_ai_proposals" && this.updatePayload) {
      if (claimUpdateError && this.updatePayload.status === "executing") {
        return Promise.resolve({ data: null, error: { message: claimUpdateError } }).then(resolve, reject);
      }
      if (!proposalRow) {
        return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      }
      const matchesFilters =
        (!this.filters.id || this.filters.id === proposalRow.id) &&
        (!this.filters.tenant_id || this.filters.tenant_id === proposalRow.tenant_id) &&
        (!this.filters.status || this.filters.status === proposalRow.status);
      if (!matchesFilters) {
        return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      }
      Object.assign(proposalRow, this.updatePayload);
      return Promise.resolve({ data: [{ id: proposalRow.id }], error: null }).then(resolve, reject);
    }
    if (this.table === "organizer_ai_knowledge_notes" && !this.insertPayload) {
      // The notes-per-tenant count query: .select("id", {count}).eq("tenant_id", x), awaited directly.
      const count = notesTable.filter((n) => n.tenant_id === this.filters.tenant_id).length;
      return Promise.resolve({ data: null, count, error: null }).then(resolve, reject);
    }
    return Promise.resolve({ data: null, error: null }).then(resolve, reject);
  }
}

const fakeAdmin = {
  from: (table) => new FakeQueryBuilder(table),
};
adminModule.createSupabaseAdmin = () => fakeAdmin;

const { confirmActionProposalAction } = require("@/lib/actions/organizer-ai");
const { SAVE_KNOWLEDGE_NOTE_ACTION } = require("@/lib/ai/registry/actions/save-knowledge-note");
const { MAX_NOTES_PER_TENANT } = require("@/lib/ai/organizer-knowledge-shared");

const TENANT_ID = "11111111-1111-4111-a111-111111111111";
const OTHER_TENANT_ID = "22222222-2222-4222-a222-222222222222";

function noteProposal(overrides) {
  return {
    id: "prop-note-1",
    tenant_id: TENANT_ID,
    user_id: "user-123",
    action_type: "save_knowledge_note",
    title: "Save Knowledge Note: Holiday Closing",
    status: "pending",
    parameters: { title: "Holiday Closing", body: "We are closed on December 25." },
    expires_at: new Date(Date.now() + 600000).toISOString(),
    conversation_id: "conv-1",
    ...overrides,
  };
}

test("1. happy path: inserts resolved title/body, status confirmed, result { noteId, title }", async () => {
  resetState();
  proposalRow = noteProposal();

  const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

  assert.equal(res.ok, true);
  assert.equal(res.result.noteId, "note-1");
  assert.equal(res.result.title, "Holiday Closing");
  assert.equal(notesTable.length, 1);
  assert.equal(notesTable[0].tenant_id, TENANT_ID);
  assert.equal(notesTable[0].title, "Holiday Closing");
  assert.equal(notesTable[0].body, "We are closed on December 25.");
  assert.equal(notesTable[0].created_by, "user-123");
  assert.equal(notesTable[0].updated_by, "user-123");
  assert.equal(proposalRow.status, "confirmed");
});

test("2. expired proposal: refused, status expired, no insert", async () => {
  resetState();
  proposalRow = noteProposal({ expires_at: new Date(Date.now() - 1000).toISOString() });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /expired/i);
  assert.equal(proposalRow.status, "expired");
  assert.equal(notesTable.length, 0);
});

test("3. reused: second confirm refused ('already confirmed...'), exactly one insert", async () => {
  resetState();
  proposalRow = noteProposal();

  const first = await confirmActionProposalAction(TENANT_ID, "prop-note-1");
  assert.equal(first.ok, true);
  assert.equal(notesTable.length, 1);

  const second = await confirmActionProposalAction(TENANT_ID, "prop-note-1");
  assert.equal(second.ok, false);
  assert.match(second.error, /already confirmed/i);
  assert.equal(notesTable.length, 1, "second confirm must not insert again");
});

test("4. two parallel confirms: exactly one insert (atomic pending->executing claim)", async () => {
  resetState();
  proposalRow = noteProposal();

  const [a, b] = await Promise.all([
    confirmActionProposalAction(TENANT_ID, "prop-note-1"),
    confirmActionProposalAction(TENANT_ID, "prop-note-1"),
  ]);

  assert.equal(notesTable.length, 1, "exactly one knowledge note insert across two parallel confirms");
  const results = [a, b];
  assert.equal(results.filter((r) => r.ok).length, 1, "exactly one of the two parallel confirms must succeed");
  assert.match(results.find((r) => !r.ok).error, /already/i, "loser must get an 'already' refusal");
});

test("5. wrong role (viewer): refused before any claim, no insert", async () => {
  resetState();
  mockUserRole = "viewer";
  proposalRow = noteProposal();

  const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /permission denied/i);
  assert.equal(proposalRow.status, "pending", "no claim must have happened");
  assert.equal(notesTable.length, 0);
  const claimCalls = dbCalls.filter(
    (c) => c.action === "update" && c.table === "organizer_ai_proposals" && c.payload.status === "executing"
  );
  assert.equal(claimCalls.length, 0, "must be refused before the role check ever reaches the claim update");
});

test("6. user mismatch: refused, no claim, no insert", async () => {
  resetState();
  proposalRow = noteProposal({ user_id: "a-different-user" });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /different user/i);
  assert.equal(proposalRow.status, "pending");
  assert.equal(notesTable.length, 0);
});

test("7. forged parameters: insert payload has tenant_id=organizerId, created_by=user.id, no extra keys", async () => {
  resetState();
  proposalRow = noteProposal({
    parameters: {
      title: "Holiday Closing",
      body: "We are closed on December 25.",
      tenant_id: "other-tenant",
      created_by: "x",
    },
  });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

  assert.equal(res.ok, true);
  assert.equal(notesTable.length, 1);
  const inserted = notesTable[0];
  assert.equal(inserted.tenant_id, TENANT_ID, "tenant_id must come from the server-derived organizerId, never stored params");
  assert.equal(inserted.created_by, "user-123", "created_by must come from the server-derived user, never stored params");
  assert.deepEqual(
    Object.keys(inserted).sort(),
    ["body", "created_by", "id", "title", "tenant_id", "updated_by"].sort(),
    "insert payload must contain exactly the expected columns, no forged extras"
  );
});

test("8. stored body that no longer validates (email): ends failed, no insert, generic invalid_parameters message", async () => {
  resetState();
  proposalRow = noteProposal({
    parameters: { title: "Contact", body: "Email owner@example.com for details." },
  });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

  assert.equal(res.ok, false);
  assert.equal(
    res.error,
    "This proposal is no longer valid. Please ask me again and I'll prepare a fresh proposal."
  );
  assert.ok(!res.error.includes("owner@example.com"), "must never leak the email back to the owner");
  assert.ok(!res.error.includes("Knowledge notes cannot contain"), "must never leak the validator's own message");
  assert.equal(proposalRow.status, "failed");
  assert.equal(notesTable.length, 0);
});

test("9. cross-tenant: proposal for another tenant not found, no insert", async () => {
  resetState();
  proposalRow = noteProposal({ tenant_id: TENANT_ID });

  const res = await confirmActionProposalAction(OTHER_TENANT_ID, "prop-note-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /not found/i);
  assert.equal(proposalRow.status, "pending");
  assert.equal(notesTable.length, 0);
});

test("10. terminal state (executing, failed): terminal-state message, no claim", async () => {
  for (const terminalStatus of ["executing", "failed"]) {
    resetState();
    proposalRow = noteProposal({ status: terminalStatus });

    const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

    assert.equal(res.ok, false);
    assert.match(res.error, /could not be completed and cannot be retried/i);
    assert.equal(proposalRow.status, terminalStatus, "status must be untouched -- no claim attempted");
    assert.equal(notesTable.length, 0);
  }
});

test("11. claim refused by DB: 'couldn't start processing' message, no insert", async () => {
  resetState();
  proposalRow = noteProposal();
  claimUpdateError = "simulated constraint violation on the claim write";

  const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /couldn't start processing/i);
  assert.ok(!res.error.includes("simulated constraint violation"), "raw DB text must never reach the caller");
  assert.equal(notesTable.length, 0);
});

test("12. post-claim failure (fake insert throws a raw DB error): status ends failed, new 'That didn't go through...' text, raw DB text absent", async () => {
  resetState();
  proposalRow = noteProposal();
  noteInsertError = 'duplicate key value violates unique constraint "organizer_ai_knowledge_notes_pkey"';

  const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

  assert.equal(res.ok, false);
  // Commit 6b: the shared non-SafeConfirmError catch-all fallback text.
  assert.equal(res.error, "That didn't go through. Please ask me again and I'll prepare a fresh proposal.");
  assert.ok(!res.error.includes("duplicate key"), "raw DB error text must never reach the caller");
  assert.equal(proposalRow.status, "failed");
  assert.equal(notesTable.length, 0, "a failed insert must leave no row behind");
});

test("13. note limit: count >= MAX_NOTES_PER_TENANT -> note_limit message, status failed, no insert", async () => {
  resetState();
  proposalRow = noteProposal();
  for (let i = 0; i < MAX_NOTES_PER_TENANT; i++) {
    notesTable.push({ id: `seed-${i}`, tenant_id: TENANT_ID, title: `Seed ${i}`, body: "x" });
  }

  const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /maximum limit of 100 knowledge notes reached/i);
  assert.equal(proposalRow.status, "failed");
  assert.equal(notesTable.length, MAX_NOTES_PER_TENANT, "no new note must be inserted over the limit");
});

test("14. registry role re-check: a narrower minimumRole than the early gate is enforced, BEFORE the claim", async () => {
  resetState();
  mockUserRole = "manager"; // passes the early ENTITY_ROLES_MANAGE check (manager/admin/owner)
  proposalRow = noteProposal();

  const originalMinimumRole = SAVE_KNOWLEDGE_NOTE_ACTION.minimumRole;
  // Spy: narrow the registry entry's own minimumRole below what the early gate allows,
  // proving confirmActionProposalAction re-checks registryDef.minimumRole itself and
  // does not just trust the earlier ENTITY_ROLES_MANAGE check.
  SAVE_KNOWLEDGE_NOTE_ACTION.minimumRole = ["owner"];
  try {
    const res = await confirmActionProposalAction(TENANT_ID, "prop-note-1");
    assert.equal(res.ok, false);
    assert.match(res.error, /permission denied/i);
    assert.equal(notesTable.length, 0, "no insert must happen when the registry re-check refuses");
    // Commit 6b: this check now runs BEFORE the atomic claim -- the row must stay
    // 'pending' (never claimed), not 'failed'.
    assert.equal(proposalRow.status, "pending", "refused before the claim -> row stays pending, never claimed");
    const claimCalls = dbCalls.filter(
      (c) => c.action === "update" && c.table === "organizer_ai_proposals" && c.payload.status === "executing"
    );
    assert.equal(claimCalls.length, 0, "must be refused before the claim update is ever attempted");
  } finally {
    SAVE_KNOWLEDGE_NOTE_ACTION.minimumRole = originalMinimumRole;
  }
});

test("15. unported types still work: promo_code_create still reaches the old branch (fallthrough untouched)", async () => {
  resetState();
  proposalRow = {
    id: "prop-promo-1",
    tenant_id: TENANT_ID,
    user_id: "user-123",
    action_type: "promo_code_create",
    status: "pending",
    parameters: { code: "SAVE10", discountType: "percentage", discountValue: 10 },
    expires_at: new Date(Date.now() + 600000).toISOString(),
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, true);
  assert.equal(promoCodesTable.length, 1, "promo_codes insert must still be reached for an unported type");
  assert.equal(promoCodesTable[0].code, "SAVE10");
  assert.equal(proposalRow.status, "confirmed");
});

test("16. commit 6b regression: the new early registryDef lookup does not affect an unported type with a normal role", async () => {
  resetState();
  mockUserRole = "manager";
  proposalRow = {
    id: "prop-promo-2",
    tenant_id: TENANT_ID,
    user_id: "user-123",
    action_type: "promo_code_create",
    status: "pending",
    parameters: { code: "SAVE20", discountType: "percentage", discountValue: 20 },
    expires_at: new Date(Date.now() + 600000).toISOString(),
  };

  // ACTION_REGISTRY.find(...) returns undefined for "promo_code_create" (registry has
  // only save_knowledge_note today), so the new early `if (registryDef && ...)` check
  // must be a no-op for this proposal and confirm must proceed exactly as before.
  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-2");

  assert.equal(res.ok, true);
  assert.equal(promoCodesTable.length, 1);
  assert.equal(promoCodesTable[0].code, "SAVE20");
  assert.equal(proposalRow.status, "confirmed");
});
