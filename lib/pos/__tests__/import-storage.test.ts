import assert from "node:assert/strict";
import test from "node:test";

import { shouldUseR2Driver, requirePrivateBucket } from "../import-storage-driver.ts";

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try { fn(); } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("storage driver selects R2 only for production deployment", () => {
  withEnv({ NODE_ENV: "production", VERCEL_ENV: "production" }, () => {
    assert.equal(shouldUseR2Driver(), true);
  });
  withEnv({ NODE_ENV: "production", VERCEL_ENV: "preview" }, () => {
    assert.equal(shouldUseR2Driver(), false);
  });
  withEnv({ NODE_ENV: "development", VERCEL_ENV: undefined }, () => {
    assert.equal(shouldUseR2Driver(), false);
  });
});

test("requirePrivateBucket rejects missing or colliding bucket config", () => {
  withEnv({ R2_PRIVATE_BUCKET: "", R2_BUCKET: "public", R2_TMP_BUCKET: "tmp" }, () => {
    assert.throws(() => requirePrivateBucket(), /separate bucket/);
  });
  withEnv({ R2_PRIVATE_BUCKET: "public", R2_BUCKET: "public", R2_TMP_BUCKET: "tmp" }, () => {
    assert.throws(() => requirePrivateBucket(), /separate bucket/);
  });
  withEnv({ R2_PRIVATE_BUCKET: "private-bucket", R2_BUCKET: "public", R2_TMP_BUCKET: "tmp" }, () => {
    assert.equal(requirePrivateBucket(), "private-bucket");
  });
});
