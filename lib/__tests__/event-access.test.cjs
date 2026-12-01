const test = require("node:test");
const assert = require("node:assert/strict");

const { isPubliclyReadableEvent, evaluateEventAccess } = require("../event-access-rules.ts");

const basePublicEvent = {
  id: "evt-1",
  status: "approved",
  visibility: "public",
  kind: "public",
  deleted_at: null,
  user_id: "owner-1",
};

test("isPubliclyReadableEvent allows only approved, public, public-kind, non-deleted events", () => {
  assert.equal(isPubliclyReadableEvent(basePublicEvent), true);
  assert.equal(isPubliclyReadableEvent({ ...basePublicEvent, status: "draft" }), false);
  assert.equal(isPubliclyReadableEvent({ ...basePublicEvent, status: "pending" }), false);
  assert.equal(isPubliclyReadableEvent({ ...basePublicEvent, status: "rejected" }), false);
  assert.equal(isPubliclyReadableEvent({ ...basePublicEvent, status: "completed" }), false);
  assert.equal(isPubliclyReadableEvent({ ...basePublicEvent, status: "unknown_xyz" }), false);
  assert.equal(isPubliclyReadableEvent({ ...basePublicEvent, visibility: "private" }), false);
  assert.equal(isPubliclyReadableEvent({ ...basePublicEvent, kind: "invitation" }), false);
  assert.equal(isPubliclyReadableEvent({ ...basePublicEvent, deleted_at: "2026-10-01T00:00:00Z" }), false);
  assert.equal(isPubliclyReadableEvent(null), false);
});

test("evaluateEventAccess denies anonymous and unrelated users on draft, private, and invitation events", () => {
  const hiddenEvents = [
    { ...basePublicEvent, status: "draft" },
    { ...basePublicEvent, visibility: "private" },
    { ...basePublicEvent, kind: "invitation", visibility: "private" },
    { ...basePublicEvent, deleted_at: "2026-10-01T00:00:00Z" },
  ];

  for (const ev of hiddenEvents) {
    assert.deepEqual(
      evaluateEventAccess(ev, { userId: null, isAdmin: false, hasTeamAccess: false }),
      { allowed: false, isPublic: false }
    );
    assert.deepEqual(
      evaluateEventAccess(ev, { userId: "unrelated-user", isAdmin: false, hasTeamAccess: false }),
      { allowed: false, isPublic: false }
    );
  }
});

test("evaluateEventAccess allows owner, active admin, and active team member on unpublished/private events", () => {
  const draftEvent = { ...basePublicEvent, status: "draft" };

  assert.deepEqual(
    evaluateEventAccess(draftEvent, { userId: "owner-1", isAdmin: false, hasTeamAccess: false }),
    { allowed: true, isPublic: false }
  );
  assert.deepEqual(
    evaluateEventAccess(draftEvent, { userId: "admin-1", isAdmin: true, hasTeamAccess: false }),
    { allowed: true, isPublic: false }
  );
  assert.deepEqual(
    evaluateEventAccess(draftEvent, { userId: "team-1", isAdmin: false, hasTeamAccess: true }),
    { allowed: true, isPublic: false }
  );
});

test("evaluateEventAccess denies missing event even for admins", () => {
  assert.deepEqual(
    evaluateEventAccess(null, { userId: "admin-1", isAdmin: true, hasTeamAccess: true }),
    { allowed: false, isPublic: false }
  );
});
