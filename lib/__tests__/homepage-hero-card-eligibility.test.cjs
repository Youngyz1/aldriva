const { test } = require("node:test");
const assert = require("node:assert/strict");

const eligibilityModule = import("../homepage-hero-card-eligibility.mjs");
const now = new Date("2026-12-04T12:00:00.000Z");
const baseCard = { is_active: true, starts_at: null, ends_at: null, kind: "event" };
const publicEvent = { visibility: "public", status: "approved", deleted_at: null, event_date: "2026-12-05T12:00:00.000Z" };

test("hero ring skips inactive, expired, and non-public live cards", async () => {
  const { isHomepageHeroCardEligible } = await eligibilityModule;
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, is_active: false }, publicEvent, now), false);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, ends_at: "2026-12-04T11:59:59.000Z" }, publicEvent, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, { ...publicEvent, visibility: "private" }, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, { ...publicEvent, status: "draft" }, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, { ...publicEvent, deleted_at: "2026-12-03T00:00:00.000Z" }, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, { ...publicEvent, event_date: "2026-12-03T12:00:00.000Z" }, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, publicEvent, now), true);
});

test("hero ring skips draft or flagged fundraisers and businesses", async () => {
  const { isHomepageHeroCardEligible } = await eligibilityModule;
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, kind: "fundraiser" }, { status: "draft" }, now), false);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, kind: "fundraiser" }, { status: "published" }, now), true);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, kind: "business" }, { status: "active", is_flagged: true }, now), false);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, kind: "business" }, { status: "active", is_flagged: false }, now), true);
});

test("hero URLs accept root-relative or HTTPS values and reject unsafe characters", async () => {
  const { isValidHomepageHeroUrl } = await eligibilityModule;
  for (const url of ["/", "/events/summer", "https://media.aldriva.com/poster.webp"]) {
    assert.equal(isValidHomepageHeroUrl(url), true, url);
  }
  for (const url of [
    "//evil.example/image.png",
    "\\\\evil.example\\image.png",
    "/events\\\\private",
    "/events with space",
    "/events\nprivate",
    "/events\u0000private",
    "http://media.aldriva.com/image.png",
    "javascript:alert(1)",
    "https://",
    null,
  ]) {
    assert.equal(isValidHomepageHeroUrl(url), false, String(url));
  }
});
