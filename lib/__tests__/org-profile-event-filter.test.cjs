const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PROFILE_FILES = [
  "app/org/[slug]/OrganizationProfileClient.tsx",
  "app/organizations/[slug]/OrganizationProfileClient.tsx",
  "app/organizers/[id]/OrganizerProfileClient.tsx",
];

test("public organization profile event queries enforce approved, public, public-kind, non-deleted filters", () => {
  for (const rel of PROFILE_FILES) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    const eventsQueryIdx = src.indexOf('.from("events")');
    assert.ok(eventsQueryIdx !== -1, `${rel} should query events`);
    const slice = src.slice(eventsQueryIdx, eventsQueryIdx + 400);

    assert.ok(slice.includes('.eq("status", "approved")'), `${rel} must filter status = approved`);
    assert.ok(slice.includes('.eq("visibility", "public")'), `${rel} must filter visibility = public`);
    assert.ok(slice.includes('.eq("kind", "public")'), `${rel} must filter kind = public`);
    assert.ok(slice.includes('.is("deleted_at", null)'), `${rel} must filter deleted_at is null`);
  }
});
