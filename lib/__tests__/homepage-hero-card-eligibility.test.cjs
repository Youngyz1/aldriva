const { test } = require("node:test");
const assert = require("node:assert/strict");

const eligibilityModule = import("../homepage-hero-card-eligibility.mjs");
const autoResumeModule = import("../../components/homepage/hero-drum-auto-resume.mjs");
const now = new Date("2026-12-04T12:00:00.000Z");
const baseCard = { is_active: true, starts_at: null, ends_at: null, kind: "event" };
const publicEvent = { visibility: "public", status: "approved", deleted_at: null, event_date: "2026-12-05T12:00:00.000Z" };

test("hero ring skips inactive, expired, and non-public live cards", async () => {
  const { isHomepageHeroCardEligible } = await eligibilityModule;
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, is_active: false }, publicEvent, now), false);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, starts_at: "2026-12-04T12:00:01.000Z" }, publicEvent, now), false);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, ends_at: "2026-12-04T11:59:59.000Z" }, publicEvent, now), false);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, starts_at: now.toISOString() }, publicEvent, now), true);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, ends_at: now.toISOString() }, publicEvent, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, { ...publicEvent, visibility: "private" }, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, { ...publicEvent, status: "draft" }, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, { ...publicEvent, deleted_at: "2026-12-03T00:00:00.000Z" }, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, { ...publicEvent, event_date: "2026-12-03T12:00:00.000Z" }, now), false);
  assert.equal(isHomepageHeroCardEligible(baseCard, publicEvent, now), true);
});

test("homepage card schedule filtering honors the current time boundaries", async () => {
  const { isHomepageHeroCardScheduled } = await eligibilityModule;
  assert.equal(isHomepageHeroCardScheduled({ is_active: true, starts_at: "2026-12-04T12:00:01.000Z", ends_at: null }, now), false);
  assert.equal(isHomepageHeroCardScheduled({ is_active: true, starts_at: now.toISOString(), ends_at: null }, now), true);
  assert.equal(isHomepageHeroCardScheduled({ is_active: true, starts_at: null, ends_at: now.toISOString() }, now), false);
  assert.equal(isHomepageHeroCardScheduled({ is_active: true, starts_at: null, ends_at: "2026-12-04T12:00:01.000Z" }, now), true);
});

test("hero ring skips draft or flagged fundraisers and businesses", async () => {
  const { isHomepageHeroCardEligible } = await eligibilityModule;
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, kind: "fundraiser" }, { status: "draft" }, now), false);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, kind: "fundraiser" }, { status: "published" }, now), true);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, kind: "business" }, { status: "active", is_flagged: true }, now), false);
  assert.equal(isHomepageHeroCardEligible({ ...baseCard, kind: "business" }, { status: "active", is_flagged: false }, now), true);
});

test("a timed-out Aldriva page check keeps its hero card visible", async () => {
  const { checkAldrivaHeroPagePublicResult, shouldHideAldrivaHeroCard } = await eligibilityModule;
  const result = await checkAldrivaHeroPagePublicResult(async () => {
    throw new Error("The remote host timed out.");
  });
  assert.equal(result, null);
  assert.equal(shouldHideAldrivaHeroCard(result), false);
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

test("hero rotation resumes five seconds after the latest interaction", async () => {
  const { restartHeroResumeTimer } = await autoResumeModule;
  let now = 0;
  let nextId = 0;
  const pending = new Map();
  const timers = {
    setTimeout(callback, delay) {
      const id = ++nextId;
      pending.set(id, { callback, at: now + delay });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
  };
  const advance = (duration) => {
    const target = now + duration;
    while (true) {
      const due = [...pending.entries()].filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      pending.delete(id);
      now = timer.at;
      timer.callback();
    }
    now = target;
  };

  const timerRef = { current: null };
  let rotationResumed = false;
  restartHeroResumeTimer(timerRef, () => { rotationResumed = true; }, 4_000, timers);
  advance(2_000);
  restartHeroResumeTimer(timerRef, () => { rotationResumed = true; }, 4_000, timers);
  advance(3_000);
  assert.equal(rotationResumed, false, "the superseded interaction timer was cleared");
  advance(2_000);
  assert.equal(rotationResumed, true, "rotation resumes five seconds after the latest interaction");
});
