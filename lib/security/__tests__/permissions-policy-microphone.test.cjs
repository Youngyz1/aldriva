/**
 * lib/security/__tests__/permissions-policy-microphone.test.cjs
 *
 * Commit 18f: Verifies Permissions-Policy in next.config.ts allows
 * microphone=(self) while preserving camera=(self) and geolocation=(self).
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "../../..");

test("18f: Permissions-Policy allows microphone=(self) and keeps camera=(self) and geolocation=(self)", () => {
  const src = fs.readFileSync(path.join(ROOT, "next.config.ts"), "utf8");
  const match = src.match(
    /key:\s*"Permissions-Policy"[\s\S]*?value:\s*"([^"]+)"/
  );
  assert.ok(match, "Permissions-Policy header value must exist in next.config.ts");

  const policy = match[1];
  assert.ok(!policy.includes("microphone=()"), "microphone=() must not remain");
  assert.match(policy, /\bcamera=\(self\)/);
  assert.match(policy, /\bmicrophone=\(self\)/);
  assert.match(policy, /\bgeolocation=\(self\)/);
});
