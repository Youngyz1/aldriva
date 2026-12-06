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
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "pending", action: "approve", slot: 2, openSlots: [2, 4] }), { ok: true, status: "published", slot: 2 });
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "pending", action: "accept", slot: 4, openSlots: [2, 4] }), { ok: true, status: "published", slot: 4 });
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "pending", action: "approve", slot: 2, openSlots: [] }), { ok: false, reason: "no_open_slots" });
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "pending", action: "approve", slot: 3, openSlots: [2, 4] }), { ok: false, reason: "slot_unavailable" });
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "pending", action: "decline", slot: null, openSlots: [] }), { ok: true, status: "declined", slot: null });
  assert.deepEqual(decideHomepageHeroRequest({ requestStatus: "published", action: "decline", slot: null, openSlots: [] }), { ok: false, reason: "already_decided" });
});

test("requester media requires a title, bounded image and allowed declared type", async () => {
  const { validateHomepageHeroRequesterMedia } = await rulesModule;
  const valid = {
    titleEn: "Community market",
    titleFr: "Marché communautaire",
    imageType: "image/png",
    imageSize: 3,
    imageBase64: "AQID",
  };
  assert.deepEqual(validateHomepageHeroRequesterMedia(valid), {
    ok: true,
    value: {
      title_en: "Community market",
      title_fr: "Marché communautaire",
      image_type: "image/png",
      image_size: 3,
      image_base64: "AQID",
    },
  });
  assert.deepEqual(validateHomepageHeroRequesterMedia({ ...valid, titleEn: " " }), { ok: false, reason: "invalid_title" });
  assert.deepEqual(validateHomepageHeroRequesterMedia({ ...valid, imageType: "image/svg+xml" }), { ok: false, reason: "invalid_image" });
  assert.deepEqual(validateHomepageHeroRequesterMedia({ ...valid, imageSize: 4 }), { ok: false, reason: "invalid_image" });
  assert.deepEqual(validateHomepageHeroRequesterMedia({ ...valid, imageSize: 10 * 1024 * 1024 + 1 }), { ok: false, reason: "invalid_image" });
  assert.deepEqual(validateHomepageHeroRequesterMedia({ ...valid, imageBase64: "AQI!" }), { ok: false, reason: "invalid_image" });
});

test("pending request cap is enforced independently of the daily request limit", async () => {
  const { canCreateHomepageHeroRequest } = await rulesModule;
  assert.deepEqual(canCreateHomepageHeroRequest({ pendingCount: 4 }), { allowed: true, reason: null });
  assert.deepEqual(canCreateHomepageHeroRequest({ pendingCount: 5 }), { allowed: false, reason: "pending_limit" });
  assert.deepEqual(canCreateHomepageHeroRequest({ pendingCount: -1 }), { allowed: false, reason: "invalid_count" });
});

test("request media keys must stay within the requester's storage namespace", async () => {
  const { isHomepageHeroRequestImageKey } = await rulesModule;
  const userId = "123e4567-e89b-42d3-a456-426614174000";
  assert.equal(isHomepageHeroRequestImageKey(`homepage-hero-requests/${userId}/safe-file.webp`, userId), true);
  assert.equal(isHomepageHeroRequestImageKey(`cms/${userId}/123e4567-e89b-42d3-a456-426614174001.webp`, userId), true);
  assert.equal(isHomepageHeroRequestImageKey(`cms/${userId}/homepage-hero-requests/123e4567-e89b-42d3-a456-426614174001.webp`, userId), true);
  assert.equal(isHomepageHeroRequestImageKey("homepage-hero-requests/other/file.webp", userId), false);
  assert.equal(isHomepageHeroRequestImageKey(`homepage-hero-requests/${userId}/../outside.webp`, userId), false);
});

test("manual approval requires a pending request, an open slot, a picture and an English title", async () => {
  const { decideHomepageHeroManualRequest } = await rulesModule;
  const complete = { requestStatus: "pending", slot: 3, openSlots: [3, 5], hasPicture: true, titleEn: "Manual title" };
  assert.deepEqual(decideHomepageHeroManualRequest(complete), { ok: true, status: "published", slot: 3 });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, hasPicture: false }), { ok: false, reason: "missing_picture" });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, titleEn: " " }), { ok: false, reason: "title_required" });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, requestStatus: "published" }), { ok: false, reason: "already_decided" });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, slot: 4 }), { ok: false, reason: "slot_unavailable" });
  assert.deepEqual(decideHomepageHeroManualRequest({ ...complete, openSlots: [] }), { ok: false, reason: "no_open_slots" });
});
