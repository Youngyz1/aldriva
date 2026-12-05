import assert from "node:assert/strict";
import test from "node:test";

import { CURRENCY_EXPONENTS } from "../money.ts";
import { formatMinorForDisplay, parseOpeningFloat } from "../open-shift-input.ts";

function pickCurrency(exp: 0 | 2 | 3): string {
  for (const [code, value] of CURRENCY_EXPONENTS.entries()) {
    if (value === exp) return code;
  }
  throw new Error(`no currency for exponent ${exp}`);
}

const C0 = pickCurrency(0);
const C2 = pickCurrency(2);
const C3 = pickCurrency(3);
console.log(`POS_OPEN_SHIFT_INPUT_CURRENCIES c0=${C0} c2=${C2} c3=${C3}`);

test("parseOpeningFloat accepts valid amounts and returns minor text", () => {
  assert.deepEqual(parseOpeningFloat("50", C2), { ok: true, minor: "5000" });
  assert.deepEqual(parseOpeningFloat("50.00", C2), { ok: true, minor: "5000" });
  assert.deepEqual(parseOpeningFloat("50,00", C2), { ok: true, minor: "5000" });
  assert.deepEqual(parseOpeningFloat("0", C2), { ok: true, minor: "0" });
  assert.deepEqual(parseOpeningFloat("0.00", C2), { ok: true, minor: "0" });

  assert.deepEqual(parseOpeningFloat("50", C0), { ok: true, minor: "50" });
  assert.deepEqual(parseOpeningFloat("0", C0), { ok: true, minor: "0" });

  assert.deepEqual(parseOpeningFloat("1.234", C3), { ok: true, minor: "1234" });
  assert.deepEqual(parseOpeningFloat("1,234", C3), { ok: true, minor: "1234" });
});

test("parseOpeningFloat rejects dot-leading/trailing forms per parseDecimalToMinor behavior", () => {
  // parseDecimalToMinor requires digits before and after dot (DECIMAL_RE), so ".5" and "5." are invalid.
  assert.deepEqual(parseOpeningFloat(".5", C2), { ok: false, reason: "invalid" });
  assert.deepEqual(parseOpeningFloat("5.", C2), { ok: false, reason: "invalid" });
});

test("parseOpeningFloat rejects empty and junk", () => {
  assert.deepEqual(parseOpeningFloat("", C2), { ok: false, reason: "empty" });
  assert.deepEqual(parseOpeningFloat("   ", C2), { ok: false, reason: "empty" });
  for (const bad of ["abc", "-5", "1.2.3", "1,2,3", "1 000"]) {
    assert.deepEqual(parseOpeningFloat(bad, C2), { ok: false, reason: "invalid" }, bad);
  }
});

test("parseOpeningFloat rejects too many decimals", () => {
  assert.deepEqual(parseOpeningFloat("5.5", C0), { ok: false, reason: "too_many_decimals" });
  assert.deepEqual(parseOpeningFloat("1.234", C2), { ok: false, reason: "too_many_decimals" });
  assert.deepEqual(parseOpeningFloat("1.2345", C3), { ok: false, reason: "too_many_decimals" });
});

test("parseOpeningFloat rejects too large values and never returns bigint", () => {
  const res = parseOpeningFloat("9999999999999999999", C0);
  assert.deepEqual(res, { ok: false, reason: "too_large" });

  const ok = parseOpeningFloat("999999999999999999", C0); // 10^18 - 1
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(typeof ok.minor, "string");
    assert.equal(ok.minor, "999999999999999999");
    assert.doesNotThrow(() => JSON.stringify(ok));
  }
});

test("formatMinorForDisplay formats by exponent and rejects malformed input", () => {
  assert.equal(formatMinorForDisplay("5000", C2), `50.00 ${C2}`);
  assert.equal(formatMinorForDisplay("0", C2), `0.00 ${C2}`);
  assert.equal(formatMinorForDisplay("50", C0), `50 ${C0}`);
  assert.equal(formatMinorForDisplay("1234", C3), `1.234 ${C3}`);

  assert.equal(formatMinorForDisplay("12.34", C2), null);
  assert.equal(formatMinorForDisplay("abc", C2), null);
  assert.equal(formatMinorForDisplay("", C2), null);
});
