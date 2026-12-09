import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

function read(file: string): string {
  return fs.readFileSync(path.join(process.cwd(), file), "utf8");
}

test("PosVoidSaleDialog calls voidPosSale and uses translated errors", () => {
  const src = read("components/pos/PosVoidSaleDialog.tsx");
  assert.ok(src.includes('import { voidPosSale } from "@/lib/actions/pos-sales";'));
  assert.ok(src.includes("voidPosSale({"));
  assert.ok(src.includes("useTranslations(\"PosErrors\")"));
  assert.ok(src.includes("toPosErrorMessageKey(res.messageKey)"));
  assert.ok(!src.includes("error.message"));
});

test("Recent sales gates void button on completed status and canManage", () => {
  const recent = read("components/pos/PosRecentSales.tsx");
  const sell = read("components/pos/PosSellScreen.tsx");
  const home = read("components/pos/PosRegisterHome.tsx");
  assert.ok(recent.includes("canVoid: boolean;"));
  assert.ok(recent.includes("canVoid && sale.status === \"completed\""));
  assert.ok(recent.includes("PosVoidSaleDialog"));
  assert.ok(sell.includes("canVoid={canManage}"));
  assert.ok(sell.includes("canManage: boolean;"));
  assert.ok(home.includes("canManage={permissions.canManage}"));
});

test("void UI does not render raw error text", () => {
  const dialog = read("components/pos/PosVoidSaleDialog.tsx");
  const action = read("lib/actions/pos-sales.ts");
  assert.ok(!dialog.includes("res.error"));
  assert.ok(!dialog.includes("err.message"));
  assert.ok(action.includes("voidPosSale"));
  assert.ok(action.includes("mapPosError"));
  assert.ok(action.includes("logPosError(\"voidPosSale\""));
});

test("void action is session-client and staff-area guarded", () => {
  const action = read("lib/actions/pos-sales.ts");
  const start = action.indexOf("export async function voidPosSale");
  const block = action.slice(start);
  assert.ok(block.includes("assertCanAccessBusinessStaffArea"));
  assert.ok(block.includes("createSupabaseServer"));
  assert.ok(block.includes('supabase.rpc("pos_void_sale"'));
  assert.ok(!block.includes("supabase-" + "admin"));
});

test("en/fr have void keys with parity", () => {
  const en = JSON.parse(read("messages/en.json"));
  const fr = JSON.parse(read("messages/fr.json"));
  const keys = [
    "voidSale",
    "voidReasonLabel",
    "voidReasonHelp",
    "voidConfirm",
    "voidCancel",
    "voidProcessing",
    "saleVoidedLabel",
  ];
  for (const k of keys) {
    assert.equal(typeof en.Pos[k], "string", "en Pos." + k);
    assert.equal(typeof fr.Pos[k], "string", "fr Pos." + k);
    assert.ok(en.Pos[k].length > 0);
    assert.ok(fr.Pos[k].length > 0);
  }
  assert.equal(typeof en.PosErrors.pos_void_not_allowed, "string");
  assert.equal(typeof fr.PosErrors.pos_void_not_allowed, "string");
  assert.deepEqual(Object.keys(en.PosErrors).sort(), Object.keys(fr.PosErrors).sort());
});
