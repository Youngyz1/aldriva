import assert from "node:assert/strict";
import test from "node:test";

import {
  mapBranchOption,
  mapCatalogResult,
  mapCloseShiftResult,
  mapLocationOption,
  mapOpenShiftResult,
  mapRegisterRow,
  mapSaleResult,
  mapSaleSummaryRow,
  mapShiftRow,
  textMinor,
  textQuantity,
} from "../normalize.ts";

test("textMinor accepts string and safe-integer number, rejects unsafe/float/junk", () => {
  assert.equal(textMinor("0"), "0");
  assert.equal(textMinor("123"), "123");
  assert.equal(textMinor("-5"), "-5");
  assert.equal(textMinor(0), "0");
  assert.equal(textMinor(42), "42");
  assert.equal(textMinor(-7), "-7");

  assert.equal(textMinor(1.2), null);
  assert.equal(textMinor(Number.MAX_SAFE_INTEGER + 1), null);
  assert.equal(textMinor("1.2"), null);
  assert.equal(textMinor(""), null);
  assert.equal(textMinor("abc"), null);
  assert.equal(textMinor(null), null);
  assert.equal(textMinor(undefined), null);
  assert.equal(textMinor({}), null);
});

test("textQuantity accepts decimal strings and finite numbers, rejects unsafe integer numbers and junk", () => {
  assert.equal(textQuantity("1"), "1");
  assert.equal(textQuantity("1.5"), "1.5");
  assert.equal(textQuantity("-0.25"), "-0.25");
  assert.equal(textQuantity(2), "2");
  assert.equal(textQuantity(1.5), "1.5");

  assert.equal(textQuantity(Number.MAX_SAFE_INTEGER + 1), null);
  assert.equal(textQuantity(Infinity), null);
  assert.equal(textQuantity(NaN), null);
  assert.equal(textQuantity("1e2"), null);
  assert.equal(textQuantity(""), null);
  assert.equal(textQuantity(null), null);
});

test("mappers handle exact RPC shapes", () => {
  const reg = mapRegisterRow({
    id: "r1", business_id: "b1", branch_id: null, default_location_id: "l1",
    code: "REG1", name: "Front", status: "active", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
  });
  assert.deepEqual(reg, {
    id: "r1", businessId: "b1", branchId: null, defaultLocationId: "l1",
    code: "REG1", name: "Front", status: "active", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
  });

  const shift = mapShiftRow({
    id: "s1", business_id: "b1", register_id: "r1", branch_id: null, cashier_user_id: "u1", staff_member_id: null,
    status: "open", currency: "HTG", opening_float_minor: "1000", opened_at: "2026-01-01T00:00:00Z", closed_at: null,
  });
  assert.equal(shift?.openingFloatMinor, "1000");
  assert.equal(shift?.closedAt, null);

  const open = mapOpenShiftResult({
    id: "s1", register_id: "r1", status: "open", currency: "HTG",
    opening_float_minor: "1000", opened_at: "2026-01-01T00:00:00Z", replayed: false,
  });
  assert.deepEqual(open, {
    id: "s1", registerId: "r1", status: "open", currency: "HTG",
    openingFloatMinor: "1000", openedAt: "2026-01-01T00:00:00Z", replayed: false,
  });

  const closeMgr = mapCloseShiftResult({
    id: "s1", status: "closed", expected_cash_minor: "1500", counted_cash_minor: "1400",
    cash_difference_minor: "-100", closed_at: "2026-01-01T01:00:00Z", replayed: false,
  }, true);
  assert.deepEqual(closeMgr, {
    id: "s1", status: "closed", closedAt: "2026-01-01T01:00:00Z", replayed: false,
    expectedCashMinor: "1500", countedCashMinor: "1400", cashDifferenceMinor: "-100",
  });

  const sale = mapSaleResult({
    id: "sale1", receipt_number: "R-1", status: "completed", currency: "HTG",
    subtotal_minor: "1000", discount_minor: "0", tax_minor: "100", tip_minor: "0",
    total_minor: "1100", amount_paid_minor: "1100", change_due_minor: "0",
    line_count: 2, sold_at: "2026-01-01T00:00:00Z", replayed: false,
  });
  assert.equal(sale?.lineCount, 2);
  assert.equal(sale?.tipMinor, "0");
  assert.equal(sale?.soldAt, "2026-01-01T00:00:00Z");

  const summary = mapSaleSummaryRow({
    id: "sale1", receipt_number: "R-1", status: "completed", currency: "HTG",
    subtotal_minor: "1000", discount_minor: "0", tax_minor: "100",
    total_minor: "1100", amount_paid_minor: "1100", change_due_minor: "0",
    sold_at: "2026-01-01T00:00:00Z",
  });
  assert.equal(summary?.totalMinor, "1100");

  const catalog = mapCatalogResult({
    currency: "HTG",
    exponent: "2",
    location_id: "loc1",
    location_active: true,
    has_more: false,
    items: [
      { item_id: "i1", name: "Coffee", sku: null, barcode: "123", unit: "cup", price_ok: true, price_minor: "250", on_hand: "10" },
      { item_id: "i2", name: "Tea", sku: "T1", barcode: null, unit: null, price_ok: false, price_minor: null, on_hand: "0" },
    ],
  });
  assert.equal(catalog?.exponent, "2");
  assert.equal(catalog?.items[0].priceMinor, "250");
  assert.equal(catalog?.items[1].priceMinor, null);
  assert.equal(catalog?.items[1].onHand, "0");

  const outputs = [reg, shift, open, closeMgr, sale, summary, catalog];
  for (const out of outputs) {
    assert.ok(out);
    assert.doesNotThrow(() => JSON.stringify(out));
    const json = JSON.stringify(out);
    assert.equal(typeof json, "string");
  }
});

test("mapCloseShiftResult with includeCashFigures false omits cash figure keys", () => {
  const out = mapCloseShiftResult({
    id: "s1", status: "closed", expected_cash_minor: "1500", counted_cash_minor: "1400",
    cash_difference_minor: "-100", closed_at: "2026-01-01T01:00:00Z", replayed: true,
  }, false);
  assert.ok(out);
  assert.deepEqual(Object.keys(out).sort(), ["closedAt", "id", "replayed", "status"]);
  assert.equal("expectedCashMinor" in out, false);
  assert.equal("countedCashMinor" in out, false);
  assert.equal("cashDifferenceMinor" in out, false);
});

test("mappers return null for malformed shapes", () => {
  assert.equal(mapRegisterRow(null), null);
  assert.equal(mapRegisterRow({}), null);
  assert.equal(mapShiftRow({ id: "s1" }), null);
  assert.equal(mapOpenShiftResult({ id: "s1", replayed: "yes" }), null);
  // manager view requires cash figure keys to be present (may be null)
  assert.equal(mapCloseShiftResult({ id: "s1", status: "closed", closed_at: "x", replayed: false }, true), null);
  const forceClosed = mapCloseShiftResult({
    id: "s1", status: "force_closed", expected_cash_minor: "1500", counted_cash_minor: null,
    cash_difference_minor: null, closed_at: "2026-01-01T01:00:00Z", replayed: false,
  }, true);
  assert.deepEqual(forceClosed, { id: "s1", status: "force_closed", closedAt: "2026-01-01T01:00:00Z", replayed: false, expectedCashMinor: "1500" });
  assert.equal(mapSaleResult({ id: "x", line_count: "2" }), null);
  assert.equal(mapCatalogResult({ currency: "HTG", exponent: "2", location_id: null, location_active: true, has_more: false, items: [{}] }), null);
});

test("mapLocationOption maps valid rows and rejects malformed rows", () => {
  assert.deepEqual(
    mapLocationOption({ id: "loc1", name: "Main", branch_id: "br1", is_default: true }),
    { id: "loc1", name: "Main", branchId: "br1", isDefault: true },
  );
  assert.deepEqual(
    mapLocationOption({ id: "loc2", name: "Warehouse", branch_id: null, is_default: false }),
    { id: "loc2", name: "Warehouse", branchId: null, isDefault: false },
  );
  assert.equal(mapLocationOption({ id: "loc1", name: "Main", branch_id: null }), null);
  assert.equal(mapLocationOption({ id: "loc1", branch_id: null, is_default: true }), null);
  assert.equal(mapLocationOption(null), null);
  assert.equal(mapLocationOption("x"), null);
});

test("mapBranchOption maps valid rows and rejects malformed rows", () => {
  assert.deepEqual(mapBranchOption({ id: "b1", label: "Downtown" }), { id: "b1", label: "Downtown" });
  assert.equal(mapBranchOption({ id: "b1" }), null);
  assert.equal(mapBranchOption({ label: "Downtown" }), null);
  assert.equal(mapBranchOption(null), null);
  assert.equal(mapBranchOption({}), null);
});
