import assert from "node:assert/strict";
import test from "node:test";

import { receivedMinor } from "../sale-summary.ts";

test("receivedMinor adds amount paid and change due", () => {
  assert.equal(receivedMinor("7094", "2906"), "10000");
  assert.equal(receivedMinor("6445", "0"), "6445");
  assert.equal(receivedMinor("0", "0"), "0");
});

test("receivedMinor returns null for invalid inputs", () => {
  for (const [paid, change] of [
    ["", "0"],
    ["-1", "0"],
    ["1.5", "0"],
    ["abc", "0"],
    ["0", ""],
    ["0", "-1"],
    ["0", "1.5"],
    ["0", "abc"],
  ] as const) {
    assert.equal(receivedMinor(paid, change), null);
  }
});
