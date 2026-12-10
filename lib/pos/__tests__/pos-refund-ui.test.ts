import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

function read(rel: string) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

test("refund dialog uses session actions and stable idempotency key", () => {
  const src = read("components/pos/PosRefundSaleDialog.tsx");
  assert.match(src, /refundPosSale/);
  assert.match(src, /getPosSaleForRefund/);
  assert.match(src, /listOpenPosShiftsForRefund/);
  assert.match(src, /makeIdempotencyKey/);
  assert.match(src, /normalizeVoidReason/);
  assert.ok(!src.includes("supabase-" + "admin"));
});

test("refund UI is wired for managers on completed/partially_refunded sales", () => {
  const recent = read("components/pos/PosRecentSales.tsx");
  const detail = read("components/pos/PosClosedShiftDetail.tsx");
  assert.match(recent, /canRefund && \(sale\.status === "completed" \|\| sale\.status === "partially_refunded"\)/);
  assert.match(detail, /canRefund && \(sale\.status === "completed" \|\| sale\.status === "partially_refunded"\)/);
  assert.match(recent, /PosRefundSaleDialog/);
  assert.match(detail, /PosRefundSaleDialog/);
});

test("shift report includes refunded statuses and cash refunds", () => {
  const src = read("lib/actions/pos-shift-reports.ts");
  assert.match(src, /countedStatuses/);
  assert.match(src, /partially_refunded/);
  assert.match(src, /pos_refunds/);
  assert.match(src, /cashRefundsMinor/);
  assert.match(src, /cashSalesMinor/);
  assert.match(src, /cashRefundsMinor/);
});
