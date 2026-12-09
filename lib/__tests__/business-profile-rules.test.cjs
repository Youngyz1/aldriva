const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildBusinessProfileActions,
  getBusinessShareImage,
  parseBusinessTagsInput,
  validateBusinessTags,
} = require("../business-profile-rules.mjs");

test("business profile tags are trimmed and accept up to eight 30-character values", () => {
  assert.deepEqual(validateBusinessTags([" Retail ", "Food", "Local"]), {
    valid: true,
    tags: ["Retail", "Food", "Local"],
  });
  assert.equal(validateBusinessTags(Array.from({ length: 8 }, (_, index) => "tag" + index)).valid, true);
  assert.equal(validateBusinessTags(["x".repeat(30)]).valid, true);
});

test("business profile tags reject too many, too long, blank, duplicate, and malformed values", () => {
  assert.deepEqual(validateBusinessTags(Array.from({ length: 9 }, (_, index) => "tag" + index)), {
    valid: false,
    error: "too_many",
  });
  assert.deepEqual(validateBusinessTags(["x".repeat(31)]), { valid: false, error: "too_long" });
  assert.deepEqual(validateBusinessTags(["   "]), { valid: false, error: "empty" });
  assert.deepEqual(validateBusinessTags(["Local", " local "]), { valid: false, error: "duplicate" });
  assert.deepEqual(validateBusinessTags("Local"), { valid: false, error: "invalid" });
  assert.deepEqual(parseBusinessTagsInput(" Retail, , Food "), { valid: true, tags: ["Retail", "Food"] });
});

test("business actions include usable contact data and city-only directions, plus Share", () => {
  const actions = buildBusinessProfileActions({
    phone: "+234 801 234 5678",
    email: "hello@example.com",
    website: "example.com/about",
    address: "12 Market Road",
    city: "Lagos",
    country: "Nigeria",
  });
  assert.deepEqual(actions.map((action) => action.kind), [
    "call",
    "whatsapp",
    "email",
    "website",
    "directions",
    "share",
  ]);
  assert.equal(actions[0].href, "tel:+2348012345678");
  assert.equal(actions[1].href, "https://wa.me/2348012345678");
  assert.equal(actions[2].href, "mailto:hello@example.com");
  assert.equal(actions[3].href, "https://example.com/about");
  assert.match(actions[4].href, /Lagos/);
  assert.doesNotMatch(actions[4].href, /Market|Nigeria/);
});

test("business actions omit invalid contact values and keep Share", () => {
  const actions = buildBusinessProfileActions({
    phone: "no number",
    email: "bad address",
    website: "javascript:alert(1)",
  });
  assert.deepEqual(actions, [{ kind: "share", href: null }]);
});

test("business share image prefers the hero and falls back to the logo", () => {
  assert.equal(getBusinessShareImage(" https://cdn.example/hero.webp ", "https://cdn.example/logo.webp"), "https://cdn.example/hero.webp");
  assert.equal(getBusinessShareImage(" ", "https://cdn.example/logo.webp"), "https://cdn.example/logo.webp");
  assert.equal(getBusinessShareImage(null, null), null);
});
