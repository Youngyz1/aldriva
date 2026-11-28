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
 * builder scoped to exactly the tables this function touches for every ported action
 * plus the terminal-fallback proof (cases 15-16, now a synthetic unregistered type --
 * see commit 12 note below), so this file owns its own fixtures and never fights
 * round1's global mutable state.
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
 *
 * Commit 10: price_change (menu_items only) is ported too (cases 17-29). The FakeQueryBuilder
 * grew a "menu_items" update branch (menuItemUpdateError toggle, same pattern as
 * noteInsertError) -- organizer_ai_proposals/organizer_ai_knowledge_notes/promo_codes
 * behavior is unchanged. The itemType "product" stale-proposal defensive refusal
 * (case 28) is a SEPARATE, intentionally differently-worded message from propose-time's
 * own refusal -- see lib/ai/registry/actions/price-change.ts's header.
 *
 * Commit 11: store_hours_update is ported too (cases 30-44). The FakeQueryBuilder grew
 * tenant_websites/website_content fixtures (mockWebsiteRow/mockContentRow) and
 * operationalSettingsModule.saveOperationalHoursWithClient is stubbed the same way
 * lib/ai/__tests__/organizer-ai-round1.test.cjs stubs it.
 *
 * Commit 12: promo_code_create is ported too (cases 45-58) -- this was the LAST
 * action_type in the old if/else chain, which now contains only the final "Unsupported
 * action type" throw. Cases 15-16 (originally written against promo_code_create as the
 * one remaining unported type) were retargeted to a synthetic "some_future_action_type"
 * that will never be registered, to keep proving the terminal fallback and the early
 * registryDef lookup's no-op behavior for a genuinely unregistered type -- same
 * invariant, accurate premise. organizerKnowledgeModule.loadLiveBusinessSettings is
 * stubbed (default: no currency on file) for the fixed_amount discountType path.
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
const operationalSettingsModule = require("@/lib/operational-settings");
const organizerKnowledgeModule = require("@/lib/ai/organizer-knowledge");

// ── Mutable mock state, reset per test via resetState() ────────────────────

let mockCurrentUser = { id: "user-123", email: "owner@test.com" };
let mockUserRole = "manager";
let proposalRow = null;
let notesTable = [];
let promoCodesTable = [];
let claimUpdateError = null;
let noteInsertError = null;
let menuItemUpdateError = null;
let promoInsertError = null;
// store_hours_update fixtures: tenant_websites / website_content, fetched independently
// by checkStale and by the executor (by design -- see store-hours-update-stale.ts).
let mockWebsiteRow = { id: "web-1" };
let mockContentRow = { content: { hours: { mon: { open: "09:00", close: "17:00" } } } };
let mockSaveHoursResult = { success: true, data: { hoursSource: "website", hasDraftHours: false } };
const dbCalls = [];

authModule.getCurrentUser = async () => mockCurrentUser;
entityAuthModule.getEntityRole = async () => mockUserRole;
operationalSettingsModule.saveOperationalHoursWithClient = async () => mockSaveHoursResult;
// Default: no business currency on file, so a fixed_amount promo confirm hits the
// no_currency refusal unless a test explicitly mocks a currency (percentage confirms
// never call this at all, matching today's behavior).
organizerKnowledgeModule.loadLiveBusinessSettings = async () => ({ currency: null });

function resetState() {
  dbCalls.length = 0;
  proposalRow = null;
  notesTable = [];
  promoCodesTable = [];
  claimUpdateError = null;
  noteInsertError = null;
  menuItemUpdateError = null;
  promoInsertError = null;
  organizerKnowledgeModule.loadLiveBusinessSettings = async () => ({ currency: null });
  mockWebsiteRow = { id: "web-1" };
  mockContentRow = { content: { hours: { mon: { open: "09:00", close: "17:00" } } } };
  mockSaveHoursResult = { success: true, data: { hoursSource: "website", hasDraftHours: false } };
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
      if (promoInsertError) {
        this._insertError = promoInsertError;
      } else {
        this._insertedRow = { id: `promo-${promoCodesTable.length + 1}`, ...payload };
        promoCodesTable.push(this._insertedRow);
      }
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
  is() { return this; }
  single() {
    if (this.table === "organizer_ai_knowledge_notes") {
      if (this._insertError) {
        return Promise.resolve({ data: null, error: { message: this._insertError } });
      }
      return Promise.resolve({ data: this._insertedRow || null, error: null });
    }
    if (this.table === "promo_codes") {
      if (this._insertError) {
        return Promise.resolve({ data: null, error: { message: this._insertError } });
      }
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
    if (this.table === "tenant_websites") {
      // By the time production code reaches this lookup, the proposal's tenant_id has
      // already been proven to match the caller's organizerId (the proposal fetch
      // above refuses any mismatch first) -- so this fixture only needs an on/off
      // toggle (mockWebsiteRow), not its own tenant matching.
      return Promise.resolve({ data: mockWebsiteRow, error: null });
    }
    if (this.table === "website_content") {
      return Promise.resolve({ data: mockContentRow, error: null });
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
    if (this.table === "menu_items" && this.updatePayload) {
      // price_change's executor updates menu_items directly (no prior fetch), awaited
      // without .single() -- same shape as the original pre-port confirm code.
      if (menuItemUpdateError) {
        return Promise.resolve({ data: null, error: { message: menuItemUpdateError } }).then(resolve, reject);
      }
      return Promise.resolve({ data: null, error: null }).then(resolve, reject);
    }
    if (this.table === "ai_kill_switches") {
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
    return Promise.resolve({ data: null, error: null }).then(resolve, reject);
  }
}

const fakeAdmin = {
  from: (table) => new FakeQueryBuilder(table),
  rpc: (fnName, args) => {
    if (fnName === "check_ai_dual_rate_limit") {
      return Promise.resolve({ data: { allowed: true, user_count: 1, org_count: 1 }, error: null });
    }
    return Promise.resolve({ data: null, error: { message: `unmocked rpc: ${fnName}` } });
  },
};
adminModule.createSupabaseAdmin = () => fakeAdmin;

const { confirmActionProposalAction } = require("@/lib/actions/organizer-ai");
const { SAVE_KNOWLEDGE_NOTE_ACTION } = require("@/lib/ai/registry/actions/save-knowledge-note");
const { PRICE_CHANGE_ACTION } = require("@/lib/ai/registry/actions/price-change");
const { STORE_HOURS_UPDATE_ACTION } = require("@/lib/ai/registry/actions/store-hours-update");
const { PROMO_CODE_CREATE_ACTION } = require("@/lib/ai/registry/actions/promo-code-create");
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

function priceChangeProposal(overrides) {
  return {
    id: "prop-price-1",
    tenant_id: TENANT_ID,
    user_id: "user-123",
    action_type: "price_change",
    title: "Update Price: Burger",
    status: "pending",
    parameters: { itemType: "menu_item", itemId: "item-1", itemName: "Burger", oldPrice: 10, newPrice: 12.5 },
    expires_at: new Date(Date.now() + 600000).toISOString(),
    conversation_id: "conv-1",
    ...overrides,
  };
}

// previousHoursSnapshot.mon must match mockContentRow's default mon hours (09:00-17:00)
// for the "not stale" happy path -- deliberately mirrored so the fixture and the
// staleness comparison agree without each test having to restate it.
function hoursProposal(overrides) {
  return {
    id: "prop-hours-1",
    tenant_id: TENANT_ID,
    user_id: "user-123",
    action_type: "store_hours_update",
    title: "Update Opening Hours",
    status: "pending",
    parameters: {
      changedHours: { mon: { open: "10:00", close: "18:00" } },
      previousHoursSnapshot: { mon: { open: "09:00", close: "17:00" } },
      summary: "Monday: 9:00 AM-5:00 PM to 10:00 AM-6:00 PM",
    },
    expires_at: new Date(Date.now() + 600000).toISOString(),
    conversation_id: "conv-1",
    ...overrides,
  };
}

function promoProposal(overrides) {
  return {
    id: "prop-promo-1",
    tenant_id: TENANT_ID,
    user_id: "user-123",
    action_type: "promo_code_create",
    title: "Create Promo Code SAVE10",
    status: "pending",
    parameters: { code: "SAVE10", discountType: "percentage", discountValue: 10, minSpend: 0, maxUses: null, expiresAt: null },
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

test("15. genuinely unregistered action type: reaches the terminal 'Unsupported action type' fallback, ends failed", async () => {
  // All four real action types (save_knowledge_note, price_change, store_hours_update,
  // promo_code_create) are registry-ported as of commit 12 -- the if/else chain in
  // lib/actions/organizer-ai.ts now contains only the final `else { throw... }`. This
  // proves that terminal fallback (and the early registryDef lookup's no-op for it)
  // still works for a type that is not, and will never be, in ACTION_REGISTRY.
  resetState();
  proposalRow = {
    id: "prop-unknown-1",
    tenant_id: TENANT_ID,
    user_id: "user-123",
    action_type: "some_future_action_type",
    status: "pending",
    parameters: {},
    expires_at: new Date(Date.now() + 600000).toISOString(),
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-unknown-1");

  assert.equal(res.ok, false);
  assert.equal(res.error, "That didn't go through. Please ask me again and I'll prepare a fresh proposal.");
  assert.equal(proposalRow.status, "failed");
});

test("16. commit 6b regression: the early registryDef lookup is a no-op for a genuinely unregistered type with a normal role", async () => {
  resetState();
  mockUserRole = "manager";
  proposalRow = {
    id: "prop-unknown-2",
    tenant_id: TENANT_ID,
    user_id: "user-123",
    action_type: "some_future_action_type",
    status: "pending",
    parameters: {},
    expires_at: new Date(Date.now() + 600000).toISOString(),
  };

  // ACTION_REGISTRY.find(...) returns undefined for this type, so the early
  // `if (registryDef && ...)` role re-check must be a no-op and confirm must proceed
  // to the claim (then fail at the terminal fallback, not at the early gate).
  const res = await confirmActionProposalAction(TENANT_ID, "prop-unknown-2");

  assert.equal(res.ok, false);
  assert.ok(!res.error.includes("Permission denied"), "must not be refused by the early registry role re-check");
  const claimCalls = dbCalls.filter(
    (c) => c.action === "update" && c.table === "organizer_ai_proposals" && c.payload.status === "executing"
  );
  assert.equal(claimCalls.length, 1, "the claim must still be attempted for an unregistered type");
  assert.equal(proposalRow.status, "failed");
});

// ── Commit 10: price_change (menu_items only) ───────────────────────────────
//
// Same case list as save_knowledge_note where applicable, plus price_change's own
// stale-product-proposal defensive refusal. lib/ai/__tests__/organizer-ai-round1.test.cjs
// already covers (and must keep passing unchanged): the propose-side "yet"-worded
// product refusal, the user-mismatch confirm test, and the stale-product confirm test
// via the full round1 harness -- this section exercises the SAME invariants through
// this file's own scoped harness, proving the registry port holds here too.

test("17. price_change happy path: updates menu_items.price, status confirmed, result { itemId, newPrice }", async () => {
  resetState();
  proposalRow = priceChangeProposal();

  const res = await confirmActionProposalAction(TENANT_ID, "prop-price-1");

  assert.equal(res.ok, true);
  assert.equal(res.result.itemId, "item-1");
  assert.equal(res.result.newPrice, 12.5);
  const priceUpdate = dbCalls.find((c) => c.action === "update" && c.table === "menu_items");
  assert.ok(priceUpdate, "must write an update to menu_items");
  assert.deepEqual(Object.keys(priceUpdate.payload).sort(), ["price", "updated_at"]);
  assert.equal(priceUpdate.payload.price, 12.5);
  assert.equal(priceUpdate.filters.organizer_id, TENANT_ID);
  assert.equal(proposalRow.status, "confirmed");
});

test("18. price_change expired proposal: refused, status expired, no update", async () => {
  resetState();
  proposalRow = priceChangeProposal({ expires_at: new Date(Date.now() - 1000).toISOString() });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-price-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /expired/i);
  assert.equal(proposalRow.status, "expired");
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 0);
});

test("19. price_change reused: second confirm refused, exactly one update", async () => {
  resetState();
  proposalRow = priceChangeProposal();

  const first = await confirmActionProposalAction(TENANT_ID, "prop-price-1");
  assert.equal(first.ok, true);

  const second = await confirmActionProposalAction(TENANT_ID, "prop-price-1");
  assert.equal(second.ok, false);
  assert.match(second.error, /already confirmed/i);
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 1);
});

test("20. price_change two parallel confirms: exactly one update (atomic claim)", async () => {
  resetState();
  proposalRow = priceChangeProposal();

  const [a, b] = await Promise.all([
    confirmActionProposalAction(TENANT_ID, "prop-price-1"),
    confirmActionProposalAction(TENANT_ID, "prop-price-1"),
  ]);

  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 1);
  const results = [a, b];
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.match(results.find((r) => !r.ok).error, /already/i);
});

test("21. price_change wrong role (viewer): refused before any claim, no update", async () => {
  resetState();
  mockUserRole = "viewer";
  proposalRow = priceChangeProposal();

  const res = await confirmActionProposalAction(TENANT_ID, "prop-price-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /permission denied/i);
  assert.equal(proposalRow.status, "pending");
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 0);
});

test("22. price_change user mismatch: refused, no claim, no update", async () => {
  resetState();
  proposalRow = priceChangeProposal({ user_id: "a-different-user" });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-price-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /different user/i);
  assert.equal(proposalRow.status, "pending");
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 0);
});

test("23. price_change forged parameters: write is scoped by organizer_id = ctx.tenantId, not a stored tenant", async () => {
  resetState();
  proposalRow = priceChangeProposal({
    parameters: {
      itemType: "menu_item",
      itemId: "item-1",
      newPrice: 9.99,
      tenant_id: "other-tenant",
      organizer_id: "other-tenant",
    },
  });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-price-1");

  assert.equal(res.ok, true);
  const priceUpdate = dbCalls.find((c) => c.action === "update" && c.table === "menu_items");
  assert.equal(priceUpdate.filters.organizer_id, TENANT_ID, "scope must come from ctx, never stored params");
  assert.deepEqual(Object.keys(priceUpdate.payload).sort(), ["price", "updated_at"], "no forged extra column reaches the write");
});

test("24. price_change cross-tenant: proposal for another tenant not found, no update", async () => {
  resetState();
  proposalRow = priceChangeProposal({ tenant_id: TENANT_ID });

  const res = await confirmActionProposalAction(OTHER_TENANT_ID, "prop-price-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /not found/i);
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 0);
});

test("25. price_change terminal state (executing, failed): terminal-state message, no claim", async () => {
  for (const terminalStatus of ["executing", "failed"]) {
    resetState();
    proposalRow = priceChangeProposal({ status: terminalStatus });

    const res = await confirmActionProposalAction(TENANT_ID, "prop-price-1");

    assert.equal(res.ok, false);
    assert.match(res.error, /could not be completed and cannot be retried/i);
    assert.equal(proposalRow.status, terminalStatus);
  }
});

test("26. price_change claim refused by DB: 'couldn't start processing' message, no update", async () => {
  resetState();
  proposalRow = priceChangeProposal();
  claimUpdateError = "simulated constraint violation on the claim write";

  const res = await confirmActionProposalAction(TENANT_ID, "prop-price-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /couldn't start processing/i);
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 0);
});

test("27. price_change post-claim failure (fake update throws a raw DB error): status ends failed, raw DB text absent", async () => {
  resetState();
  proposalRow = priceChangeProposal();
  menuItemUpdateError = 'column "price" is of type numeric but expression is of type text';

  const res = await confirmActionProposalAction(TENANT_ID, "prop-price-1");

  assert.equal(res.ok, false);
  assert.equal(res.error, "That didn't go through. Please ask me again and I'll prepare a fresh proposal.");
  assert.ok(!res.error.includes("column \"price\""), "raw DB error text must never reach the caller");
  assert.equal(proposalRow.status, "failed");
});

test("28. price_change stale product proposal: defensively refused with the confirm-side (no 'yet') wording, never writes menu_items or products", async () => {
  resetState();
  // Simulates a proposal row that could only exist from before proposePriceChange
  // started refusing itemType "product" at propose time.
  proposalRow = priceChangeProposal({
    parameters: { itemType: "product", itemId: "prod-own", newPrice: 42.5 },
  });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-price-1");

  assert.equal(res.ok, false, "confirm must refuse a product price change");
  assert.equal(
    res.error,
    "Store product prices are set through Stripe and can't be changed from here. Please update the price from the Products page."
  );
  assert.ok(!res.error.includes("yet"), "confirm-side wording has no 'yet' -- that's propose-side only");
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 0);
  assert.equal(dbCalls.filter((c) => c.table === "products").length, 0);
  assert.equal(proposalRow.status, "failed");
});

test("29. price_change: minimumRole and writableColumns match the live tool exactly", () => {
  const { ENTITY_ROLES_MANAGE } = require("@/lib/entity-auth");
  assert.deepEqual([...PRICE_CHANGE_ACTION.minimumRole], [...ENTITY_ROLES_MANAGE]);
  assert.deepEqual([...PRICE_CHANGE_ACTION.writableColumns], ["price", "updated_at"]);
});

// ── Commit 11: store_hours_update ────────────────────────────────────────────
//
// Same case list as save_knowledge_note/price_change where applicable. Persistence
// goes through saveOperationalHoursWithClient (stubbed here, same technique
// lib/ai/__tests__/organizer-ai-round1.test.cjs uses), so "column-level write" is
// verified by capturing the merged hours object passed to it instead of a raw table
// update payload.

test("30. store_hours_update happy path: merges the changed day, calls saveOperationalHoursWithClient, status confirmed", async () => {
  resetState();
  proposalRow = hoursProposal();
  const capturedHours = [];
  operationalSettingsModule.saveOperationalHoursWithClient = async (input) => {
    capturedHours.push(input.hours);
    return mockSaveHoursResult;
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, true);
  assert.equal(capturedHours.length, 1);
  assert.deepEqual(capturedHours[0].mon, { open: "10:00", close: "18:00" });
  assert.equal(res.result.hoursSummary, "Monday: 9:00 AM-5:00 PM to 10:00 AM-6:00 PM");
  assert.equal(proposalRow.status, "confirmed");
});

test("31. store_hours_update expired proposal: refused, status expired, no save call", async () => {
  resetState();
  proposalRow = hoursProposal({ expires_at: new Date(Date.now() - 1000).toISOString() });
  let saveCalls = 0;
  operationalSettingsModule.saveOperationalHoursWithClient = async () => {
    saveCalls += 1;
    return mockSaveHoursResult;
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /expired/i);
  assert.equal(proposalRow.status, "expired");
  assert.equal(saveCalls, 0);
});

test("32. store_hours_update reused: second confirm refused, exactly one save call", async () => {
  resetState();
  proposalRow = hoursProposal();
  let saveCalls = 0;
  operationalSettingsModule.saveOperationalHoursWithClient = async () => {
    saveCalls += 1;
    return mockSaveHoursResult;
  };

  const first = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");
  assert.equal(first.ok, true);

  const second = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");
  assert.equal(second.ok, false);
  assert.match(second.error, /already confirmed/i);
  assert.equal(saveCalls, 1);
});

test("33. store_hours_update two parallel confirms: exactly one save call (atomic claim)", async () => {
  resetState();
  proposalRow = hoursProposal();
  let saveCalls = 0;
  operationalSettingsModule.saveOperationalHoursWithClient = async () => {
    saveCalls += 1;
    return mockSaveHoursResult;
  };

  const [a, b] = await Promise.all([
    confirmActionProposalAction(TENANT_ID, "prop-hours-1"),
    confirmActionProposalAction(TENANT_ID, "prop-hours-1"),
  ]);

  assert.equal(saveCalls, 1);
  const results = [a, b];
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.match(results.find((r) => !r.ok).error, /already/i);
});

test("34. store_hours_update wrong role (viewer): refused before any claim, no save call", async () => {
  resetState();
  mockUserRole = "viewer";
  proposalRow = hoursProposal();
  let saveCalls = 0;
  operationalSettingsModule.saveOperationalHoursWithClient = async () => {
    saveCalls += 1;
    return mockSaveHoursResult;
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /permission denied/i);
  assert.equal(proposalRow.status, "pending");
  assert.equal(saveCalls, 0);
});

test("35. store_hours_update user mismatch: refused, no claim, no save call", async () => {
  resetState();
  proposalRow = hoursProposal({ user_id: "a-different-user" });
  let saveCalls = 0;
  operationalSettingsModule.saveOperationalHoursWithClient = async () => {
    saveCalls += 1;
    return mockSaveHoursResult;
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /different user/i);
  assert.equal(proposalRow.status, "pending");
  assert.equal(saveCalls, 0);
});

test("36. store_hours_update forged parameters: website lookup is scoped by ctx.tenantId, a forged tenant_id in params is ignored", async () => {
  resetState();
  proposalRow = hoursProposal({
    parameters: {
      changedHours: { mon: { open: "10:00", close: "18:00" } },
      previousHoursSnapshot: { mon: { open: "09:00", close: "17:00" } },
      summary: "forged test",
      tenant_id: "other-tenant",
      organizer_id: "other-tenant",
    },
  });
  const websiteLookups = [];
  const realFrom = fakeAdmin.from;
  adminModule.createSupabaseAdmin = () => ({
    from: (table) => {
      const qb = realFrom(table);
      if (table === "tenant_websites") {
        const originalEq = qb.eq.bind(qb);
        qb.eq = (col, val) => {
          if (col === "tenant_id") websiteLookups.push(val);
          return originalEq(col, val);
        };
      }
      return qb;
    },
    rpc: fakeAdmin.rpc,
  });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  adminModule.createSupabaseAdmin = () => fakeAdmin;
  assert.equal(res.ok, true);
  assert.ok(
    websiteLookups.every((v) => v === TENANT_ID),
    `website lookup must always use ctx.tenantId (${TENANT_ID}), never a stored param; got ${JSON.stringify(websiteLookups)}`
  );
});

test("37. store_hours_update cross-tenant: proposal for another tenant not found, no save call", async () => {
  resetState();
  proposalRow = hoursProposal({ tenant_id: TENANT_ID });
  let saveCalls = 0;
  operationalSettingsModule.saveOperationalHoursWithClient = async () => {
    saveCalls += 1;
    return mockSaveHoursResult;
  };

  const res = await confirmActionProposalAction(OTHER_TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /not found/i);
  assert.equal(saveCalls, 0);
});

test("38. store_hours_update terminal state (executing, failed): terminal-state message, no claim", async () => {
  for (const terminalStatus of ["executing", "failed"]) {
    resetState();
    proposalRow = hoursProposal({ status: terminalStatus });

    const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

    assert.equal(res.ok, false);
    assert.match(res.error, /could not be completed and cannot be retried/i);
    assert.equal(proposalRow.status, terminalStatus);
  }
});

test("39. store_hours_update claim refused by DB: 'couldn't start processing' message, no save call", async () => {
  resetState();
  proposalRow = hoursProposal();
  claimUpdateError = "simulated constraint violation on the claim write";
  let saveCalls = 0;
  operationalSettingsModule.saveOperationalHoursWithClient = async () => {
    saveCalls += 1;
    return mockSaveHoursResult;
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /couldn't start processing/i);
  assert.equal(saveCalls, 0);
});

test("40. store_hours_update post-claim failure (save reports a generic failure): status ends failed, new fallback text", async () => {
  resetState();
  proposalRow = hoursProposal();
  operationalSettingsModule.saveOperationalHoursWithClient = async () => ({ success: false, code: "db_error" });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, false);
  assert.equal(res.error, "That didn't go through. Please ask me again and I'll prepare a fresh proposal.");
  assert.equal(proposalRow.status, "failed");
});

test("41. store_hours_update legacy-shape proposal: defensively refused, same stale_hours message as today, no save call", async () => {
  resetState();
  proposalRow = hoursProposal({
    parameters: { hours: { mon: { open: "09:00", close: "17:00" } } },
  });
  let saveCalls = 0;
  operationalSettingsModule.saveOperationalHoursWithClient = async () => {
    saveCalls += 1;
    return mockSaveHoursResult;
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, false);
  assert.equal(
    res.error,
    "This proposal uses an older format and cannot be confirmed safely. Please request a new hours change proposal."
  );
  assert.equal(saveCalls, 0);
  assert.equal(proposalRow.status, "failed");
});

test("42. store_hours_update stale (hours changed since proposal was created): refused with the day-conflict message, no save call", async () => {
  resetState();
  // mockContentRow's current mon hours (09:00-17:00) no longer match this proposal's
  // stored previousHoursSnapshot (08:00-16:00) -- someone else changed hours since.
  proposalRow = hoursProposal({
    parameters: {
      changedHours: { mon: { open: "10:00", close: "18:00" } },
      previousHoursSnapshot: { mon: { open: "08:00", close: "16:00" } },
      summary: "stale test",
    },
  });
  let saveCalls = 0;
  operationalSettingsModule.saveOperationalHoursWithClient = async () => {
    saveCalls += 1;
    return mockSaveHoursResult;
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /hours changed since this proposal was created \(conflict on MON\)/i);
  assert.equal(saveCalls, 0);
  assert.equal(proposalRow.status, "failed");
});

test("43. store_hours_update: today_tag is preserved from live hours when changedTodayTag is absent (no new field, no new rejection)", async () => {
  resetState();
  mockContentRow = {
    content: {
      hours: { mon: { open: "09:00", close: "17:00" }, today_tag: "Open late Fridays" },
    },
  };
  proposalRow = hoursProposal();
  const capturedHours = [];
  operationalSettingsModule.saveOperationalHoursWithClient = async (input) => {
    capturedHours.push(input.hours);
    return mockSaveHoursResult;
  };

  const res = await confirmActionProposalAction(TENANT_ID, "prop-hours-1");

  assert.equal(res.ok, true);
  assert.equal(capturedHours[0].today_tag, "Open late Fridays");
  assert.deepEqual(capturedHours[0].mon, { open: "10:00", close: "18:00" });
});

test("44. store_hours_update: minimumRole matches ENTITY_ROLES_MANAGE exactly", () => {
  const { ENTITY_ROLES_MANAGE } = require("@/lib/entity-auth");
  assert.deepEqual([...STORE_HOURS_UPDATE_ACTION.minimumRole], [...ENTITY_ROLES_MANAGE]);
});

// ── Commit 12: promo_code_create ────────────────────────────────────────────
//
// Same case list as the other ports, plus the no_currency / fixed_amount-success
// pair (the one piece of real branching logic this executor has). After this
// commit the old if/else chain in lib/actions/organizer-ai.ts contains only the
// final "Unsupported action type" throw.

test("45. promo_code_create happy path (percentage): inserts percent_off only, status confirmed, result { promoId, code }", async () => {
  resetState();
  proposalRow = promoProposal();

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, true);
  assert.equal(res.result.code, "SAVE10");
  assert.ok(res.result.promoId);
  const inserted = promoCodesTable[promoCodesTable.length - 1];
  assert.equal(inserted.tenant_id, TENANT_ID);
  assert.equal(inserted.percent_off, 10);
  assert.ok(!("fixed_off_minor" in inserted), "percentage confirm must never set fixed_off_minor");
  assert.ok(!("fixed_currency" in inserted), "percentage confirm must never set fixed_currency");
  assert.equal(proposalRow.status, "confirmed");
});

test("46. promo_code_create expired proposal: refused, status expired, no insert", async () => {
  resetState();
  proposalRow = promoProposal({ expires_at: new Date(Date.now() - 1000).toISOString() });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /expired/i);
  assert.equal(proposalRow.status, "expired");
  assert.equal(promoCodesTable.length, 0);
});

test("47. promo_code_create reused: second confirm refused, exactly one insert", async () => {
  resetState();
  proposalRow = promoProposal();

  const first = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");
  assert.equal(first.ok, true);

  const second = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");
  assert.equal(second.ok, false);
  assert.match(second.error, /already confirmed/i);
  assert.equal(promoCodesTable.length, 1);
});

test("48. promo_code_create two parallel confirms: exactly one insert (atomic claim)", async () => {
  resetState();
  proposalRow = promoProposal();

  const [a, b] = await Promise.all([
    confirmActionProposalAction(TENANT_ID, "prop-promo-1"),
    confirmActionProposalAction(TENANT_ID, "prop-promo-1"),
  ]);

  assert.equal(promoCodesTable.length, 1);
  const results = [a, b];
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.match(results.find((r) => !r.ok).error, /already/i);
});

test("49. promo_code_create wrong role (viewer): refused before any claim, no insert", async () => {
  resetState();
  mockUserRole = "viewer";
  proposalRow = promoProposal();

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /permission denied/i);
  assert.equal(proposalRow.status, "pending");
  assert.equal(promoCodesTable.length, 0);
});

test("50. promo_code_create user mismatch: refused, no claim, no insert", async () => {
  resetState();
  proposalRow = promoProposal({ user_id: "a-different-user" });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /different user/i);
  assert.equal(proposalRow.status, "pending");
  assert.equal(promoCodesTable.length, 0);
});

test("51. promo_code_create forged parameters: insert tenant_id = ctx.tenantId, forged extras never reach the write", async () => {
  resetState();
  proposalRow = promoProposal({
    parameters: {
      code: "SAVE10",
      discountType: "percentage",
      discountValue: 10,
      minSpend: 0,
      maxUses: null,
      expiresAt: null,
      tenant_id: "other-tenant",
      is_active: false,
    },
  });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, true);
  const inserted = promoCodesTable[promoCodesTable.length - 1];
  assert.equal(inserted.tenant_id, TENANT_ID, "tenant_id must come from ctx, never a stored param");
  assert.equal(inserted.is_active, true, "is_active is always set true by the executor, never taken from stored params");
  assert.deepEqual(
    Object.keys(inserted).sort(),
    ["code", "expires_at", "id", "is_active", "max_uses", "min_subtotal_minor", "percent_off", "tenant_id"].sort(),
    "insert payload must contain exactly the expected columns, no forged extras"
  );
});

test("52. promo_code_create cross-tenant: proposal for another tenant not found, no insert", async () => {
  resetState();
  proposalRow = promoProposal({ tenant_id: TENANT_ID });

  const res = await confirmActionProposalAction(OTHER_TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /not found/i);
  assert.equal(promoCodesTable.length, 0);
});

test("53. promo_code_create terminal state (executing, failed): terminal-state message, no claim", async () => {
  for (const terminalStatus of ["executing", "failed"]) {
    resetState();
    proposalRow = promoProposal({ status: terminalStatus });

    const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

    assert.equal(res.ok, false);
    assert.match(res.error, /could not be completed and cannot be retried/i);
    assert.equal(proposalRow.status, terminalStatus);
  }
});

test("54. promo_code_create claim refused by DB: 'couldn't start processing' message, no insert", async () => {
  resetState();
  proposalRow = promoProposal();
  claimUpdateError = "simulated constraint violation on the claim write";

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.match(res.error, /couldn't start processing/i);
  assert.equal(promoCodesTable.length, 0);
});

test("55. promo_code_create post-claim failure (fake insert throws a raw DB error): status ends failed, raw DB text absent", async () => {
  resetState();
  proposalRow = promoProposal();
  promoInsertError = 'duplicate key value violates unique constraint "promo_codes_tenant_id_code_key"';

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.equal(res.error, "That didn't go through. Please ask me again and I'll prepare a fresh proposal.");
  assert.ok(!res.error.includes("duplicate key"), "raw DB error text must never reach the caller");
  assert.equal(proposalRow.status, "failed");
});

test("56. promo_code_create fixed_amount with no business currency on file: no_currency refusal, no insert", async () => {
  resetState();
  proposalRow = promoProposal({
    parameters: { code: "FLAT5", discountType: "fixed_amount", discountValue: 5, minSpend: 0, maxUses: null, expiresAt: null },
  });
  // Default mock already returns { currency: null } -- explicit here for clarity.
  organizerKnowledgeModule.loadLiveBusinessSettings = async () => ({ currency: null });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.equal(
    res.error,
    "Cannot create a fixed-amount promo code because no business currency is set. Set currency in your website/business settings first."
  );
  assert.equal(promoCodesTable.length, 0);
  assert.equal(proposalRow.status, "failed");
});

test("57. promo_code_create fixed_amount with a business currency on file: fixed_off_minor + fixed_currency set, percent_off absent", async () => {
  resetState();
  proposalRow = promoProposal({
    parameters: { code: "FLAT5", discountType: "fixed_amount", discountValue: 5, minSpend: 20, maxUses: 100, expiresAt: null },
  });
  organizerKnowledgeModule.loadLiveBusinessSettings = async () => ({ currency: "eur" });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, true);
  const inserted = promoCodesTable[promoCodesTable.length - 1];
  assert.equal(inserted.fixed_off_minor, 500);
  assert.equal(inserted.fixed_currency, "EUR", "currency must be uppercased");
  assert.equal(inserted.min_subtotal_minor, 2000);
  assert.equal(inserted.max_uses, 100);
  assert.ok(!("percent_off" in inserted), "fixed_amount confirm must never set percent_off");
});

test("58. promo_code_create: minimumRole and writableColumns match the live tool exactly", () => {
  const { ENTITY_ROLES_MANAGE } = require("@/lib/entity-auth");
  assert.deepEqual([...PROMO_CODE_CREATE_ACTION.minimumRole], [...ENTITY_ROLES_MANAGE]);
  assert.deepEqual(
    [...PROMO_CODE_CREATE_ACTION.writableColumns].sort(),
    ["code", "expires_at", "fixed_currency", "fixed_off_minor", "is_active", "max_uses", "min_subtotal_minor", "percent_off"].sort()
  );
});

// ── Commit 13: cross-field validation at confirm (validateAll) ─────────────
//
// A stored proposal whose individual fields all pass but whose COMBINATION is invalid
// (percentage out of 1-90, a garbage discountType, a negative minSpend that resolveFields'
// per-field coercion alone would never catch) must fail at confirm exactly like a
// re-validation failure: FieldValidationError("*", ...) -> SafeConfirmError
// invalid_parameters -> the generic "no longer valid" text, nothing more specific
// leaked, status failed, no insert.
//
// price_change's itemId/itemType field validators were also tightened this commit
// (non-empty string; exactly "menu_item"/"product") -- see price-change.ts. A
// nonexistent-itemId -> "that item no longer exists" executor-level check was
// DELIBERATELY NOT added: it would require .select("id") + a zero-rows check on the
// menu_items update, which breaks the pre-existing, unedited
// "confirmActionProposal writes to ai_tool_invocations audit table" test in
// lib/ai/__tests__/organizer-ai-round1.test.cjs (its menu_items mock always resolves an
// awaited update to an empty array, never a real "row found" simulation). See the port
// report for commit 13.

test("59. promo_code_create stored with percentage 100 (out of 1-90 range): failed, no insert, generic invalid_parameters text", async () => {
  resetState();
  proposalRow = promoProposal({
    parameters: { code: "SAVE100", discountType: "percentage", discountValue: 100, minSpend: 0, maxUses: null, expiresAt: null },
  });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.equal(
    res.error,
    "This proposal is no longer valid. Please ask me again and I'll prepare a fresh proposal."
  );
  assert.ok(!res.error.includes("Percentage discount"), "the specific validateAll message must never reach the owner");
  assert.equal(promoCodesTable.length, 0);
  assert.equal(proposalRow.status, "failed");
});

test("60. promo_code_create stored with a garbage discountType: failed, no insert, generic invalid_parameters text", async () => {
  resetState();
  proposalRow = promoProposal({
    parameters: { code: "SAVE10", discountType: "banana", discountValue: 10, minSpend: 0, maxUses: null, expiresAt: null },
  });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.equal(
    res.error,
    "This proposal is no longer valid. Please ask me again and I'll prepare a fresh proposal."
  );
  assert.equal(promoCodesTable.length, 0);
  assert.equal(proposalRow.status, "failed");
});

test("61. promo_code_create stored with a negative minSpend: failed, no insert, generic invalid_parameters text", async () => {
  resetState();
  proposalRow = promoProposal({
    parameters: { code: "SAVE10", discountType: "percentage", discountValue: 10, minSpend: -5, maxUses: null, expiresAt: null },
  });

  const res = await confirmActionProposalAction(TENANT_ID, "prop-promo-1");

  assert.equal(res.ok, false);
  assert.equal(
    res.error,
    "This proposal is no longer valid. Please ask me again and I'll prepare a fresh proposal."
  );
  assert.equal(promoCodesTable.length, 0);
  assert.equal(proposalRow.status, "failed");
});

test("62. proposePromoCode still refuses an out-of-range percentage with today's exact message", async () => {
  const { proposePromoCode } = require("@/lib/ai/organizer-tools");
  const ctx = { tenantId: TENANT_ID, userId: "user-123", role: "manager", conversationId: null };

  await assert.rejects(
    () => proposePromoCode(ctx, { code: "TOOBIG", discountType: "percentage", discountValue: 95 }),
    (err) => {
      assert.equal(err.message, "Percentage discount must be between 1% and 90%.");
      return true;
    }
  );
});

test("63. proposePromoCode refuses a negative minSpend (now shared with confirm via the same validateAll)", async () => {
  const { proposePromoCode } = require("@/lib/ai/organizer-tools");
  const ctx = { tenantId: TENANT_ID, userId: "user-123", role: "manager", conversationId: null };

  await assert.rejects(
    () => proposePromoCode(ctx, { code: "BADMIN", discountType: "percentage", discountValue: 10, minSpend: -5 }),
    (err) => {
      assert.equal(err.message, "Minimum spend must be zero or a positive number.");
      return true;
    }
  );
});

test("64. price_change itemId/itemType field validators reject an empty id and a garbage item type (shape only, not existence)", async () => {
  resetState();
  proposalRow = priceChangeProposal({ parameters: { itemType: "menu_item", itemId: "", newPrice: 12.5 } });
  const emptyIdRes = await confirmActionProposalAction(TENANT_ID, "prop-price-1");
  assert.equal(emptyIdRes.ok, false);
  assert.equal(
    emptyIdRes.error,
    "This proposal is no longer valid. Please ask me again and I'll prepare a fresh proposal."
  );

  resetState();
  proposalRow = priceChangeProposal({ parameters: { itemType: "gift_card", itemId: "item-1", newPrice: 12.5 } });
  const badTypeRes = await confirmActionProposalAction(TENANT_ID, "prop-price-1");
  assert.equal(badTypeRes.ok, false);
  assert.equal(
    badTypeRes.error,
    "This proposal is no longer valid. Please ask me again and I'll prepare a fresh proposal."
  );
  assert.equal(dbCalls.filter((c) => c.action === "update" && c.table === "menu_items").length, 0);
});
