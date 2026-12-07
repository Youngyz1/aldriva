const test = require("node:test");
const assert = require("node:assert/strict");
const rulesPromise = import("../business-profile-details.mjs");
const imageRulesPromise = import("../image-host-rules.mjs");

function week(overrides = {}) {
  return { mon: { closed: true }, tue: { closed: true }, wed: { closed: true }, thu: { closed: true }, fri: { closed: true }, sat: { closed: true }, sun: { closed: true }, ...overrides };
}

test("hours validation accepts closed days, multiple ranges and the Open 24 hours value", async () => {
  const { validateBusinessOpeningHours } = await rulesPromise;
  const result = validateBusinessOpeningHours(week({
    mon: { ranges: [{ open: "00:00", close: "23:59" }] },
    tue: { ranges: [{ open: "09:00", close: "12:00" }, { open: "13:00", close: "17:00" }] },
  }));
  assert.equal(result.valid, true);
  assert.deepEqual(result.hours.mon.ranges[0], { open: "00:00", close: "23:59" });
});

test("hours validation rejects malformed keys, non-string times and equal endpoints", async () => {
  const { validateBusinessOpeningHours } = await rulesPromise;
  assert.equal(validateBusinessOpeningHours({ monday: { closed: true } }).valid, false);
  assert.equal(validateBusinessOpeningHours({ mon: { closed: true, ranges: [] } }).valid, false);
  assert.equal(validateBusinessOpeningHours({ mon: { ranges: [{ open: 900, close: "17:00" }] } }).valid, false);
  assert.equal(validateBusinessOpeningHours({ mon: { ranges: [{ open: "09:00", close: "09:00" }] } }).valid, false);
});

test("hours validation rejects same-day, overnight and Sunday-to-Monday overlaps", async () => {
  const { validateBusinessOpeningHours } = await rulesPromise;
  assert.deepEqual(validateBusinessOpeningHours(week({
    mon: { ranges: [{ open: "09:00", close: "13:00" }, { open: "12:30", close: "16:00" }] },
  })), { valid: false, error: "overlap" });
  assert.deepEqual(validateBusinessOpeningHours(week({
    mon: { ranges: [{ open: "22:00", close: "02:00" }] },
    tue: { ranges: [{ open: "01:00", close: "03:00" }] },
  })), { valid: false, error: "overlap" });
  assert.deepEqual(validateBusinessOpeningHours(week({
    sun: { ranges: [{ open: "22:00", close: "02:00" }] },
    mon: { ranges: [{ open: "01:00", close: "03:00" }] },
  })), { valid: false, error: "overlap" });
});

test("hours validation allows touching overnight ranges without overlap", async () => {
  const { validateBusinessOpeningHours } = await rulesPromise;
  assert.equal(validateBusinessOpeningHours(week({
    mon: { ranges: [{ open: "22:00", close: "02:00" }] },
    tue: { ranges: [{ open: "02:00", close: "03:00" }] },
  })).valid, true);
});

test("open status handles overnight ranges, Sunday wrap and consecutive 23:59 closes", async () => {
  const { getBusinessOpeningStatus } = await rulesPromise;
  const overnight = week({ mon: { ranges: [{ open: "22:00", close: "02:00" }] } });
  assert.equal(getBusinessOpeningStatus(overnight, "UTC", new Date("2024-01-02T01:30:00Z")).isOpen, true);
  const sundayWrap = week({ sun: { ranges: [{ open: "22:00", close: "02:00" }] } });
  assert.equal(getBusinessOpeningStatus(sundayWrap, "UTC", new Date("2024-01-01T01:30:00Z")).isOpen, true);
  const consecutive = week({
    mon: { ranges: [{ open: "00:00", close: "23:59" }] },
    tue: { ranges: [{ open: "00:00", close: "23:59" }] },
  });
  assert.equal(getBusinessOpeningStatus(consecutive, "UTC", new Date("2024-01-01T12:00:00Z")).isOpen24Hours, true);
  assert.equal(getBusinessOpeningStatus(consecutive, "UTC", new Date("2024-01-01T23:59:30Z")).isOpen, true);
  assert.equal(getBusinessOpeningStatus(consecutive, "UTC", new Date("2024-01-02T00:00:00Z")).isOpen, true);
});

test("opening status is closed before opening, after closing, and between split shifts", async () => {
  const { getBusinessOpeningStatus } = await rulesPromise;
  const hours = week({ mon: { ranges: [{ open: "09:00", close: "12:00" }, { open: "13:00", close: "17:00" }] } });
  assert.equal(getBusinessOpeningStatus(hours, "UTC", new Date("2024-01-08T08:59:00Z")).isOpen, false);
  assert.equal(getBusinessOpeningStatus(hours, "UTC", new Date("2024-01-08T12:30:00Z")).isOpen, false);
  assert.equal(getBusinessOpeningStatus(hours, "UTC", new Date("2024-01-08T17:01:00Z")).isOpen, false);
  assert.equal(getBusinessOpeningStatus(hours, "UTC", new Date("2024-01-08T10:00:00Z")).isOpen, true);
});

test("Friday overnight hours include Saturday at 01:00 and close by Saturday at 03:00", async () => {
  const { getBusinessOpeningStatus } = await rulesPromise;
  const hours = week({ fri: { ranges: [{ open: "22:00", close: "02:00" }] } });
  assert.equal(getBusinessOpeningStatus(hours, "UTC", new Date("2024-01-05T22:30:00Z")).isOpen, true);
  assert.equal(getBusinessOpeningStatus(hours, "UTC", new Date("2024-01-06T01:00:00Z")).isOpen, true);
  assert.equal(getBusinessOpeningStatus(hours, "UTC", new Date("2024-01-06T03:00:00Z")).isOpen, false);
});

test("Sunday overnight hours remain open Monday at 01:00", async () => {
  const { getBusinessOpeningStatus } = await rulesPromise;
  const hours = week({ sun: { ranges: [{ open: "22:00", close: "02:00" }] } });
  assert.equal(getBusinessOpeningStatus(hours, "UTC", new Date("2024-01-08T01:00:00Z")).isOpen, true);
});

test("status follows the business timezone and is omitted for an invalid or empty zone", async () => {
  const { getBusinessOpeningStatus, isValidBusinessTimezone } = await rulesPromise;
  const hours = week({ sun: { ranges: [{ open: "16:00", close: "17:00" }] } });
  const status = getBusinessOpeningStatus(hours, "America/Los_Angeles", new Date("2024-01-01T00:30:00Z"));
  assert.equal(status.isOpen, true);
  assert.equal(status.today, "sun");
  assert.equal(getBusinessOpeningStatus(hours, "UTC", new Date("2024-01-01T00:30:00Z")).isOpen, false);
  assert.equal(getBusinessOpeningStatus(hours, "", new Date("2024-01-01T00:30:00Z")), null);
  assert.equal(isValidBusinessTimezone(null), true);
  assert.equal(isValidBusinessTimezone("Not/A_Timezone"), false);
});

test("gallery validation enforces the 12-image limit, HTTPS and the shared image host allowlist", async () => {
  const { validateBusinessGallery, parseBusinessGallery } = await rulesPromise;
  const { safeAbsoluteImageSrc } = await imageRulesPromise;
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL = "https://media.aldriva.test";
  const photos = Array.from({ length: 12 }, (_, index) => ({
    url: "https://media.aldriva.test/business/" + index + ".webp",
    alt: "Photo " + (index + 1),
  }));
  assert.equal(validateBusinessGallery(photos).valid, true);
  assert.equal(validateBusinessGallery(photos.slice(0, 11)).valid, true);
  assert.deepEqual(validateBusinessGallery([...photos, photos[0]]), { valid: false, error: "too_many" });
  assert.equal(validateBusinessGallery([{ url: "http://media.aldriva.test/a.webp", alt: "A" }]).valid, false);
  assert.equal(validateBusinessGallery([{ url: "https://other.example/a.webp", alt: "A" }]).valid, false);
  assert.equal(validateBusinessGallery([{ url: "https://project.supabase.co/storage/a.webp", alt: "A" }]).valid, true);
  assert.equal(validateBusinessGallery([{ url: "https://media.aldriva.test/a.webp", alt: " " }]).valid, false);
  assert.equal(parseBusinessGallery("{bad-json}"), null);
  assert.equal(safeAbsoluteImageSrc("https://media.aldriva.test/a.webp"), "https://media.aldriva.test/a.webp");
  assert.equal(safeAbsoluteImageSrc("https://evil.example/a.webp"), null);
});

test("social links match each allowlisted host and reject schemes, subdomain lookalikes and unknown platforms", async () => {
  const { validateBusinessSocialLinks, parseBusinessSocialLinks } = await rulesPromise;
  const links = {
    facebook: "https://m.facebook.com/example",
    instagram: "https://www.instagram.com/example",
    x: "https://x.com/example",
    tiktok: "https://www.tiktok.com/@example",
    youtube: "https://youtu.be/example",
    linkedin: "https://www.linkedin.com/company/example",
  };
  assert.equal(validateBusinessSocialLinks(links).valid, true);
  assert.equal(validateBusinessSocialLinks({ facebook: "http://facebook.com/example" }).valid, false);
  assert.equal(validateBusinessSocialLinks({ facebook: "https://facebook.com" }).valid, false);
  assert.equal(validateBusinessSocialLinks({ facebook: "https://facebook.com/?ref=directory" }).valid, true);
  assert.equal(validateBusinessSocialLinks({ facebook: "https://facebook.com.evil.com/example" }).valid, false);
  assert.equal(validateBusinessSocialLinks({ facebook: "https://facebook.com:443/example" }).valid, false);
  assert.equal(validateBusinessSocialLinks({ x: "https://instagram.com/example" }).valid, false);
  assert.equal(validateBusinessSocialLinks({ bluesky: "https://bsky.app/profile/example" }).valid, false);
  assert.equal(parseBusinessSocialLinks("{bad-json}"), null);
});
