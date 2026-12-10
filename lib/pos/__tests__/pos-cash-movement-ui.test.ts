import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "../../..");

function read(rel: string) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

test("cash movement action has guards, money parsing, idempotency, mapped errors", () => {
  const src = read("lib/actions/pos-cash-movements.ts");
  assert.match(src, /recordPosCashMovement/);
  assert.match(src, /assertCanAccessBusinessStaffArea/);
  assert.match(src, /parseOpeningFloat/);
  assert.match(src, /validateIdempotencyKey/);
  assert.match(src, /normalizeVoidReason/);
  assert.match(src, /pos_record_cash_movement/);
  assert.match(src, /mapPosError/);
  assert.match(src, /logPosError\("recordPosCashMovement"/);
  assert.match(src, /p_amount_minor:\s*parsedAmount\.minor/);
});

test("cash movement dialog uses stable idempotency key and amount/reason inputs", () => {
  const src = read("components/pos/PosCashMovementDialog.tsx");
  assert.match(src, /makeIdempotencyKey/);
  assert.match(src, /useState\(\(\) => makeIdempotencyKey\(\)\)/);
  assert.match(src, /cashMovementAmountLabel/);
  assert.match(src, /cashMovementReasonLabel/);
  assert.match(src, /parseOpeningFloat/);
  assert.match(src, /normalizeVoidReason/);
  assert.match(src, /recordPosCashMovement/);
});

test("sell screen and shift detail expose cash movements", () => {
  const sell = read("components/pos/PosSellScreen.tsx");
  assert.match(sell, /PosCashMovementsPanel/);
  assert.match(sell, /canCashMovement/);
  const detail = read("components/pos/PosClosedShiftDetail.tsx");
  assert.match(detail, /cashMovementListTitle/);
  assert.match(detail, /shiftsRefundsByMethod/);
  assert.match(detail, /shiftsCashPayIns/);
  assert.match(detail, /shiftsCashPayOuts/);
});
