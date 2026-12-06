import assert from "node:assert/strict";
import test from "node:test";

import { isDefaultTaxLabel } from "../tax-label.ts";

test("isDefaultTaxLabel treats empty/default tax labels as default", () => {
  for (const value of [null, undefined, "", "  ", "Tax", "TAX", "Taxe", " taxe "]) {
    assert.equal(isDefaultTaxLabel(value), true, String(value));
  }
});

test("isDefaultTaxLabel keeps custom tax labels", () => {
  for (const value of ["VAT", "TVA", "Sales tax"]) {
    assert.equal(isDefaultTaxLabel(value), false, value);
  }
});
