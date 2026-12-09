import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { POS_ERROR_HINTS, POS_EXTRA_ERROR_KEYS } from "../errors.ts";
import { toPosErrorMessageKey } from "../error-key.ts";

function read(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

function readJson(rel: string): any {
  return JSON.parse(read(rel));
}

test("settings action maps DB errors and never returns raw DB text", () => {
  const source = read("lib/actions/pos-settings.ts");
  assert.ok(source.includes("mapPosError("), "must map db errors");
  assert.ok(source.includes("logPosError("), "must log db errors server-side");
  assert.ok(source.includes('posFail("not_allowed")'), "not_allowed uses posFail");
  assert.ok(source.includes('posFail("pos_bad_currency")'));
  assert.ok(source.includes('posFail("pos_bad_tax_rate")'));
  assert.ok(source.includes('posFail("pos_bad_tax_label")'));
  assert.ok(source.includes('posFail("pos_bad_tax_country")'));
  assert.ok(!source.includes("error.message"), "must not return raw db message");
  assert.ok(!source.includes("error: hint"), "must not return raw hint as message");
  assert.ok(!source.includes("hint || error.message"), "must not leak raw text");
});

test("new POS settings codes map to keys present in both languages", () => {
  const en = readJson("messages/en.json");
  const fr = readJson("messages/fr.json");
  const codes = ["pos_bad_tax_rate", "pos_bad_tax_label", "pos_bad_tax_country", "pos_currency_locked"];
  for (const code of codes) {
    assert.equal(toPosErrorMessageKey(code), code);
    assert.equal(typeof en.PosErrors[code], "string");
    assert.equal(typeof fr.PosErrors[code], "string");
    assert.ok(en.PosErrors[code].trim().length > 0);
    assert.ok(fr.PosErrors[code].trim().length > 0);
  }
  for (const code of ["pos_bad_tax_rate", "pos_bad_tax_label", "pos_bad_tax_country"]) {
    assert.ok(POS_EXTRA_ERROR_KEYS.includes(code as never), `missing extra key ${code}`);
  }
  assert.ok(POS_ERROR_HINTS.includes("pos_currency_locked" as never));
});

test("settings form translates messageKey via PosErrors", () => {
  const source = read("components/pos/PosSettingsForm.tsx");
  assert.ok(source.includes('useTranslations("PosErrors")'));
  assert.ok(source.includes("toPosErrorMessageKey(result.messageKey)"));
  assert.ok(!source.includes("setError(result.error)"), "must not render raw error");
});




test("currency locked prop renders readOnly currency input behavior by source", () => {
  const form = read("components/pos/PosSettingsForm.tsx");
  assert.ok(form.includes("currencyLocked?: boolean"));
  assert.ok(form.includes("readOnly={currencyLocked}"));
  assert.ok(form.includes("aria-readonly={currencyLocked}"));
  assert.ok(form.includes('t("currencyLockedNote")'));
  const biz = read("app/dashboard/businesses/[id]/pos/settings/page.tsx");
  const org = read("app/dashboard/org/[id]/pos/settings/page.tsx");
  for (const [name, src] of [["biz", biz], ["org", org]]) {
    assert.ok(src.includes("isPosCurrencyLocked"), name+" missing lock check");
    assert.ok(src.includes("pos_sales"), name+" missing pos_sales check");
    assert.ok(src.includes("pos_shifts"), name+" missing pos_shifts check");
    assert.ok(src.includes("currencyLocked={currencyLocked}"), name+" missing prop");
    assert.ok(src.includes("head: true"), name+" missing head count");
  }
});
