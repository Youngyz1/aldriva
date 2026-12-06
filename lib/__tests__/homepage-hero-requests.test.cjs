const { test } = require("node:test");
const assert = require("node:assert/strict");

const rulesModule = import("../homepage-hero-request-rules.mjs");

test("promote request validates link shape without fetching it and normalizes through the hero resolver", async () => {
  const { validateHomepageHeroRequestPayload } = await rulesModule;
  const normalized = [];
  const normalize = (value) => {
    normalized.push(value);
    if (value === "/events/a") return value;
    if (value === "https://example.com/page") return value;
    throw new Error("invalid");
  };
  const path = validateHomepageHeroRequestPayload({ link: " /events/a ", note: "ignored", phone: "ignored" }, normalize);
  assert.deepEqual(path, { ok: true, value: { link_url: "/events/a" } });
  const external = validateHomepageHeroRequestPayload({ link: "https://example.com/page" }, normalize);
  assert.deepEqual(external, { ok: true, value: { link_url: "https://example.com/page" } });
  assert.deepEqual(normalized, ["/events/a", "https://example.com/page"]);
  assert.equal(validateHomepageHeroRequestPayload({ link: "example.com/page" }, normalize).ok, false);
  assert.equal(validateHomepageHeroRequestPayload({ link: "http://example.com/page" }, normalize).ok, false);
  assert.equal(validateHomepageHeroRequestPayload({ link: "//example.com/page" }, normalize).ok, false);
});

test("promote request ignores fields other than the link", async () => {
  const { validateHomepageHeroRequestPayload } = await rulesModule;
  const normalize = (value) => value;
  assert.deepEqual(
    validateHomepageHeroRequestPayload({ link: "/events/a", note: { ignored: true }, phone: 123, user_id: "attacker" }, normalize),
    { ok: true, value: { link_url: "/events/a" } },
  );
});

test("promote request allows five-per-day budget and rejects pending duplicates or exhausted rate limits", async () => {
  const { canSubmitHomepageHeroRequest } = await rulesModule;
  assert.equal(canSubmitHomepageHeroRequest({ hasPending: false, rateLimit: { allowed: true, remaining: 0 } }).allowed, true);
  assert.deepEqual(canSubmitHomepageHeroRequest({ hasPending: true, rateLimit: { allowed: true } }), { allowed: false, reason: "pending" });
  assert.deepEqual(canSubmitHomepageHeroRequest({ hasPending: false, rateLimit: { allowed: false } }), { allowed: false, reason: "rate_limited" });
  assert.deepEqual(canSubmitHomepageHeroRequest({ hasPending: false, rateLimit: { unavailable: true } }), { allowed: false, reason: "rate_limit_unavailable" });
});

test("admin decision rules require a pending request and an open selected slot", async () => {
  const { decideHomepageHeroRequest } = await rulesModule;
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "pending", action: "approve", slot: 2, openSlots: [2, 4] }), { ok: true, status: "approved", slot: 2 });
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "pending", action: "approve", slot: 2, openSlots: [] }), { ok: false, reason: "no_open_slots" });
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "pending", action: "approve", slot: 3, openSlots: [2, 4] }), { ok: false, reason: "slot_unavailable" });
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "pending", action: "decline", slot: null, openSlots: [] }), { ok: true, status: "declined", slot: null });
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "approved", action: "decline", slot: null, openSlots: [] }), { ok: false, reason: "already_decided" });
});

test("manual approval requires a pending request, an open slot, a picture and an English title", async () => {
  const { decideHomepageHeroManualRequest } = await rulesModule;
  const complete = { requestStatus: "pending", slot: 3, openSlots: [3, 5], hasPicture: true, titleEn: "Manual title" };
  assert.deepEqual(decideHomepageHeroManualRequest(complete), { ok: true, status: "approved", slot: 3 });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, hasPicture: false }), { ok: false, reason: "missing_picture" });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, titleEn: " " }), { ok: false, reason: "title_required" });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, requestStatus: "approved" }), { ok: false, reason: "already_decided" });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, slot: 4 }), { ok: false, reason: "slot_unavailable" });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, openSlots: [] }), { ok: false, reason: "no_open_slots" });
});
