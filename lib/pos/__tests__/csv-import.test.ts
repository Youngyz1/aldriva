import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_ITEM_TYPES,
  ALLOWED_ROW_KINDS,
  BOOKING_MODES,
  POS_IMPORT_NORMALIZED_KEYS,
  PRICE_TYPES,
  PUBLISH_VALUES,
  assertPosImport290ListsMatch,
  chunkRowsForStaging,
  csvSafeCell,
  extractPosImport290Lists,
  parseCsv,
  suggestMapping,
} from "../csv-import.ts";

function baseMap(overrides: Partial<Record<(typeof POS_IMPORT_NORMALIZED_KEYS)[number], string>> = {}) {
  return {
    row_kind: "kind",
    name: "name",
    sku: "sku",
    barcode: "barcode",
    description: "description",
    selling_price: "price",
    ...overrides,
  };
}

function parse(text: string, map = baseMap(), currency = "USD") {
  return parseCsv(text, { headerMapping: map, currency });
}

test("quoted commas and newlines, escaped quotes", () => {
  const csv = 'kind,name,sku,barcode,description,price\nproduct,"Widget, Large",SKU1,,"A ""great"" widget\nwith lines",10.00\n';
  const res = parse(csv);
  assert.equal(res.refused, false);
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].raw.name, "Widget, Large");
  assert.equal(res.rows[0].normalized.description, 'A "great" widget\nwith lines');
  assert.equal(res.rows[0].normalized.name, "Widget, Large");
});

test("BOM, CRLF, empty lines keep original record numbers", () => {
  const csv = '\uFEFFkind,name,sku,barcode,description,price\r\n\r\nproduct,Widget,SKU1,,Long enough description,10.00\r\n\r\nproduct,Widget2,SKU2,,Another long description,5.00\r\n';
  const res = parse(csv);
  assert.equal(res.refused, false);
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].row_number, 3); // header=1, empty=2, first data=3
  assert.equal(res.rows[1].row_number, 5);
});

test("duplicate headers refused", () => {
  const res = parse("kind,name,sku,SKU,barcode,description,price\nproduct,A,1,2,,desc,1.00\n", { ...baseMap(), sku: "sku" });
  assert.equal(res.refused, true);
  assert.equal(res.refusal?.code, "csv_duplicate_header");
});

test("missing mapped required header refuses file", () => {
  const res = parseCsv("kind,name,sku\nproduct,A,1\n", { headerMapping: { row_kind: "kind", name: "name", sku: "missing" }, currency: "USD" });
  assert.equal(res.refused, true);
  assert.equal(res.refusal?.code, "csv_missing_mapped_header");
});

test("bad delimiter file semicolon or tab", () => {
  const semi = parse("kind;name;sku;barcode;description;price\nproduct;A;S1;;desc;1.00\n");
  assert.equal(semi.refused, true);
  assert.equal(semi.refusal?.code, "csv_bad_delimiter");
  const tab = parse("kind\tname\tsku\nproduct\tA\tS1\n");
  assert.equal(tab.refused, true);
  assert.equal(tab.refusal?.code, "csv_bad_delimiter");
});

test("binary and XLSX signatures refused", () => {
  const xlsx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  const r1 = parseCsv(xlsx, { headerMapping: baseMap(), currency: "USD" });
  assert.equal(r1.refused, true);
  assert.equal(r1.refusal?.code, "csv_binary_file");
  const nul = "kind,name,sku,barcode\0\nproduct,A,1,\n";
  const r2 = parse(nul);
  assert.equal(r2.refused, true);
  assert.equal(r2.refusal?.code, "csv_binary_file");
});

test("over-limit rows/columns/cell/row size", () => {
  const headers = Array.from({ length: 101 }, (_, i) => `c${i}`).join(",");
  const rCols = parse(headers + "\n" + Array.from({ length: 101 }, () => "x").join(",") + "\n");
  assert.equal(rCols.refused, true);
  assert.equal(rCols.refusal?.code, "csv_too_many_columns");

  const bigCell = "a".repeat(2001);
  const rCell = parse(`kind,name,sku,barcode,description,price\nproduct,${bigCell},S1,,Long enough description,1.00\n`);
  assert.equal(rCell.refused, false);
  assert.ok(rCell.errors.some((e) => e.code === "csv_cell_too_large"));
  assert.equal(rCell.rows[0].status, "error");

  const baseHeader = "kind,name,sku,barcode,description,price";
  const baseRow = ["product","Widget","S1","","Long enough description","1.00"];
  for (let i = 0; i < 96; i += 1) baseRow.push("x"); // 102 columns total
  const rTooManyColsRow = parse(baseHeader + "\n" + baseRow.join(",") + "\n");
  assert.equal(rTooManyColsRow.refused, false);
  assert.ok(rTooManyColsRow.errors.some((e) => e.code === "csv_too_many_columns"));
  assert.equal(rTooManyColsRow.rows[0].status, "error");

  const manyRows = ["kind,name,sku,barcode,description,price", ...Array.from({ length: 5001 }, (_, i) => `product,Name${i},SKU${i},,Long enough description,1.00`)].join("\n");
  const rRows = parse(manyRows);
  assert.equal(rRows.refused, true);
  assert.equal(rRows.refusal?.code, "csv_too_many_rows");
});

test("25,000-error refusal saves nothing", () => {
  const header = "kind,name,sku,barcode,description,price,cost,min_stock,reorder_qty,opening_stock";
  const map = { ...baseMap(), cost_price: "cost", min_stock: "min_stock", reorder_quantity: "reorder_qty", opening_stock: "opening_stock" };
  const lines2 = [header];
  for (let i = 0; i < 5000; i += 1) lines2.push("bad,,, , ,abc,abc,abc,abc");
  const res = parseCsv(lines2.join("\n") + "\n", { headerMapping: map, currency: "USD" });
  assert.equal(res.refused, true);
  assert.equal(res.refusal?.code, "csv_too_many_errors");
  assert.equal(res.rows.length, 0);
});

test("USD vs XOF vs KWD price validation via money.ts (D3)", () => {
  const usd = parse("kind,name,sku,barcode,description,price\nproduct,A,S1,,Long enough description,10.555\n", baseMap(), "USD");
  assert.ok(usd.errors.some((e) => e.field === "selling_price" && e.code === "pos_money_bad_decimals"));

  const xof = parse("kind,name,sku,barcode,description,price\nproduct,A,S1,,Long enough description,10.5\n", baseMap(), "XOF");
  assert.ok(xof.errors.some((e) => e.field === "selling_price" && e.code === "pos_money_bad_decimals"));

  const kwd = parse("kind,name,sku,barcode,description,price\nproduct,Widget,S1,,Long enough description,10.123\n", baseMap(), "KWD");
  assert.equal(kwd.refused, false);
  assert.equal(kwd.rows[0].normalized.selling_price, "10.123");
  assert.equal(kwd.rows[0].status, "valid");
});

test("negative price rejected", () => {
  const res = parse("kind,name,sku,barcode,description,price\nproduct,A,S1,,Long enough description,-1.00\n");
  assert.ok(res.errors.some((e) => e.field === "selling_price"));
  assert.equal(res.rows[0].status, "error");
});

test("chunking boundaries 500/501 rows and 2000/2001 errors", () => {
  const rows500 = Array.from({ length: 500 }, (_, i) => ({ row_number: i + 2, raw: {}, normalized: Object.fromEntries(POS_IMPORT_NORMALIZED_KEYS.map(k => [k, ""])) as any, status: "valid" as const, match_kind: null }));
  const chunks500 = chunkRowsForStaging(rows500, []);
  assert.equal(chunks500.length, 1);
  assert.equal(chunks500[0].rows.length, 500);

  const rows501 = Array.from({ length: 501 }, (_, i) => ({ row_number: i + 2, raw: {}, normalized: Object.fromEntries(POS_IMPORT_NORMALIZED_KEYS.map(k => [k, ""])) as any, status: "valid" as const, match_kind: null }));
  const chunks501 = chunkRowsForStaging(rows501, []);
  assert.equal(chunks501.length, 2);
  assert.equal(chunks501[0].rows.length, 500);
  assert.equal(chunks501[1].rows.length, 1);

  const errs2000 = Array.from({ length: 2000 }, (_, i) => ({ row_number: 2, severity: "error" as const, field: null, code: "e", message: "m" + i }));
  const rows1 = [{ row_number: 2, raw: {}, normalized: Object.fromEntries(POS_IMPORT_NORMALIZED_KEYS.map(k => [k, ""])) as any, status: "error" as const, match_kind: null }];
  const c2000 = chunkRowsForStaging(rows1, errs2000);
  assert.equal(c2000.length, 1);
  assert.equal(c2000[0].errors.length, 2000);

  const errs2001 = [...errs2000, { row_number: 2, severity: "error" as const, field: null, code: "e", message: "m2001" }];
  const c2001 = chunkRowsForStaging(rows1, errs2001);
  assert.ok(c2001.length >= 1);
  assert.ok(c2001.every(c => c.errors.length <= 2000));
  assert.equal(c2001.reduce((n,c)=>n+c.errors.length,0), 2001);
});

test("csvSafeCell prefixes risky cells", () => {
  assert.equal(csvSafeCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(csvSafeCell("+1"), "'+1");
  assert.equal(csvSafeCell("-1"), "'-1");
  assert.equal(csvSafeCell("@foo"), "'@foo");
  assert.equal(csvSafeCell("\tfoo"), "'\tfoo");
  assert.equal(csvSafeCell("\rfoo"), "'\rfoo");
  assert.equal(csvSafeCell("safe"), "safe");
  assert.equal(csvSafeCell(123), "123");
});

test("suggestMapping is case/space/underscore insensitive and only suggests", () => {
  const s = suggestMapping(["Item Name", "SKU Code", "Sale Price", "Qty", "EAN"]);
  assert.equal(s.name, "Item Name");
  assert.equal(s.sku, "SKU Code");
  assert.equal(s.selling_price, "Sale Price");
  assert.equal(s.opening_stock, "Qty");
  assert.equal(s.barcode, "EAN");
});

test("row_kind required no default; bad kind => pos_import_bad_kind", () => {
  const res = parse("kind,name,sku,barcode,description,price\n,Widget,S1,,Long enough description,1.00\n");
  assert.ok(res.errors.some((e) => e.code === "pos_import_bad_kind"));
  assert.equal(res.rows[0].status, "error");
});

test("draft_incomplete for incomplete sellable rows per appendix", () => {
  const res = parse("kind,name,sku,barcode,description,price\nproduct,Widget,S1,,short,1.00\n");
  assert.equal(res.rows[0].status, "draft_incomplete");
  assert.ok(res.errors.some((e) => e.code === "pos_import_draft_incomplete"));

  const menuMissing = parse("kind,name,sku,barcode,description,price,section\nmenu_item,Burger,S2,,Long enough description,,\n", { ...baseMap(), section: "section" });
  assert.equal(menuMissing.rows[0].status, "draft_incomplete");
});

test("normalized contains only 18 keys and raw keeps original headers", () => {
  const res = parse("kind,name,sku,barcode,description,price,custom_col\nproduct,Widget,S1,,Long enough description,1.00,hello\n", { ...baseMap() });
  assert.deepEqual(Object.keys(res.rows[0].normalized).sort(), [...POS_IMPORT_NORMALIZED_KEYS].sort());
  assert.equal(res.rows[0].raw.custom_col, "hello");
});

test("bad UTF-8 encoding refused with csv_bad_encoding", () => {
  // Windows-1252 0xE9 for é in "café"
  const bytes = new Uint8Array([107, 105, 110, 100, 44, 110, 97, 109, 101, 44, 115, 107, 117, 10, 112, 114, 111, 100, 117, 99, 116, 44, 99, 97, 102, 0xe9, 44, 83, 49, 10]);
  const res = parseCsv(bytes, { headerMapping: baseMap(), currency: "USD" });
  assert.equal(res.refused, true);
  assert.equal(res.refusal?.code, "csv_bad_encoding");
});

test("row_number is record number; newline inside quotes does not add a number; empty lines count", () => {
  const csv = 'kind,name,sku,barcode,description,price\nproduct,"Multi\nline",S1,,Long enough description,1.00\n\nbadkind,Bad,S2,,Long enough description,1.00\n';
  const res = parse(csv);
  assert.equal(res.refused, false);
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].row_number, 2); // header=1, record 2 contains quoted newline
  assert.equal(res.rows[0].normalized.name, "Multi\nline");
  assert.equal(res.rows[1].row_number, 4); // empty line is record 3
  assert.equal(res.rows[1].status, "error");
  assert.ok(res.errors.some((e) => e.row_number === 4 && e.code === "pos_import_bad_kind"));
});

test("missing required mappings refused with csv_missing_required_mapping", () => {
  const csv = "kind,name,sku,barcode,description,price\nproduct,A,S1,,Long enough description,1.00\n";
  const r1 = parseCsv(csv, { headerMapping: { name: "name", sku: "sku" }, currency: "USD" });
  assert.equal(r1.refused, true);
  assert.equal(r1.refusal?.code, "csv_missing_required_mapping");
  assert.match(r1.refusal?.message ?? "", /row_kind/);

  const r2 = parseCsv(csv, { headerMapping: { row_kind: "kind", sku: "sku" }, currency: "USD" });
  assert.equal(r2.refused, true);
  assert.equal(r2.refusal?.code, "csv_missing_required_mapping");
  assert.match(r2.refusal?.message ?? "", /name/);

  const r3 = parseCsv(csv, { headerMapping: { row_kind: "kind", name: "name" }, currency: "USD" });
  assert.equal(r3.refused, true);
  assert.equal(r3.refusal?.code, "csv_missing_required_mapping");
  assert.match(r3.refusal?.message ?? "", /sku\|barcode/);
});

test("row size checked separately for raw and normalized as jsonb::text bytes", () => {
  // Build a raw value that pushes raw jsonb text over 131072 bytes while normalized stays small.
  const big = "x".repeat(131050);
  const csv = `kind,name,sku,barcode,description,price,notes\nproduct,Widget,S1,,Long enough description,1.00,${big}\n`;
  const res = parseCsv(csv, { headerMapping: { ...baseMap(), description: "description" }, currency: "USD" });
  assert.equal(res.refused, false);
  assert.ok(res.errors.some((e) => e.code === "row_too_large" && /raw/.test(e.message)));
  assert.equal(res.rows[0].status, "error");

  // Normalized over limit: description mapped into normalized.description (18 keys total) can be large.
  const bigDesc = "d".repeat(131060);
  const csv2 = `kind,name,sku,barcode,description,price\nproduct,Widget,S1,,${bigDesc},1.00\n`;
  const res2 = parse(csv2);
  assert.equal(res2.refused, false);
  assert.ok(res2.errors.some((e) => e.code === "row_too_large" && /normalized/.test(e.message)));
  assert.equal(res2.rows[0].status, "error");
});

test("chunkRowsForStaging never emits row_number 0 file-level errors", () => {
  const rows = [{ row_number: 2, raw: {}, normalized: Object.fromEntries(POS_IMPORT_NORMALIZED_KEYS.map(k => [k, ""])) as any, status: "error" as const, match_kind: null }];
  const errors = [
    { row_number: 0, severity: "error" as const, field: null, code: "file_level", message: "nope" },
    { row_number: 2, severity: "error" as const, field: "name", code: "bad", message: "bad" },
  ];
  const chunks = chunkRowsForStaging(rows, errors);
  assert.ok(chunks.length >= 1);
  for (const c of chunks) {
    assert.ok(c.errors.every((e) => e.row_number !== 0));
  }
  assert.equal(chunks.reduce((n, c) => n + c.errors.length, 0), 1);
});

test("row size boundary just under and just over 131072 jsonb::text bytes", () => {
  const make = (n: number) => {
    const notes = "x".repeat(n);
    const csv = `kind,name,sku,barcode,description,price,notes\nproduct,Widget,S1,,Long enough description,1.00,${notes}\n`;
    return parseCsv(csv, { headerMapping: { ...baseMap() }, currency: "USD" });
  };
  // Find boundary around raw size by adjusting notes length.
  let underN = 0;
  for (let n = 130900; n < 131200; n += 1) {
    const r = make(n);
    const tooBig = r.errors.some((e) => e.code === "row_too_large" && /raw/.test(e.message));
    if (!tooBig) underN = n; else { break; }
  }
  const under = make(underN);
  assert.ok(!under.errors.some((e) => e.code === "row_too_large" && /raw/.test(e.message)));
  const over = make(underN + 1);
  assert.ok(over.errors.some((e) => e.code === "row_too_large" && /raw/.test(e.message)));
  assert.equal(over.rows[0].status, "error");
});

test("parser never emits pending; covers valid, draft_incomplete, and error statuses", () => {
  const csv = [
    "kind,name,sku,barcode,description,price",
    "product,Valid Product,S1,,This description is definitely long enough,1.00",
    "product,Draft Product,S3,,short,1.00",
    "badkind,Bad Product,S4,,This description is definitely long enough,1.00",
  ].join("\n") + "\n";
  const res = parse(csv);
  assert.equal(res.refused, false);
  assert.equal(res.rows.length, 3);
  assert.ok(res.rows.every((r) => (r.status as string) !== "pending"));
  assert.equal(res.rows[0].status, "valid");
  assert.equal(res.rows[1].status, "draft_incomplete");
  assert.equal(res.rows[2].status, "error");
});

test("1001-char non-inventory description stays valid with no parser warning (290 owns truncation warning)", () => {
  const csv = `kind,name,sku,barcode,description,price\nproduct,Long Desc,S1,,${"D".repeat(1001)},1.00\n`;
  const res = parse(csv);
  assert.equal(res.refused, false);
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].status, "valid");
  assert.ok(!res.errors.some((e) => e.code === "inventory_description_truncated_due_to_limit"));
  assert.ok(!res.errors.some((e) => e.severity === "warning"));
});

test("price_type validation matches 290 allowed values (one_time, subscription), blank allowed", () => {
  const bad = parse("kind,name,sku,barcode,description,price,price_type\nproduct,Widget,S1,,Long enough description,1.00,monthly\n", { ...baseMap(), price_type: "price_type" });
  assert.ok(bad.errors.some((e) => e.code === "pos_import_bad_price_type"));
  assert.equal(bad.rows[0].status, "error");

  const ok = parse("kind,name,sku,barcode,description,price,price_type\nproduct,Widget,S1,,Long enough description,1.00,subscription\n", { ...baseMap(), price_type: "price_type" });
  assert.ok(!ok.errors.some((e) => e.code === "pos_import_bad_price_type"));
  assert.equal(ok.rows[0].normalized.price_type, "subscription");

  const blank = parse("kind,name,sku,barcode,description,price,price_type\ninventory_item,Widget,S1,,Long enough description,1.00,\n", { ...baseMap(), price_type: "price_type" });
  assert.ok(!blank.errors.some((e) => e.code === "pos_import_bad_price_type"));
});

test("booking_mode validation matches 290/222 allowed values (timed, date_only), blank allowed", () => {
  const bad = parse("kind,name,sku,barcode,description,price,booking_mode\nservice,Widget,S1,,Long enough description,1.00,weekly\n", { ...baseMap(), booking_mode: "booking_mode" });
  assert.ok(bad.errors.some((e) => e.code === "pos_import_bad_booking_mode"));
  assert.equal(bad.rows[0].status, "error");

  const ok = parse("kind,name,sku,barcode,description,price,booking_mode\nservice,Widget,S1,,Long enough description,1.00,date_only\n", { ...baseMap(), booking_mode: "booking_mode" });
  assert.ok(!ok.errors.some((e) => e.code === "pos_import_bad_booking_mode"));
  assert.equal(ok.rows[0].normalized.booking_mode, "date_only");

  const blank = parse("kind,name,sku,barcode,description,price,booking_mode\nproduct,Widget,S1,,Long enough description,1.00,\n", { ...baseMap(), booking_mode: "booking_mode" });
  assert.ok(!blank.errors.some((e) => e.code === "pos_import_bad_booking_mode"));
});

test("publish applies only to menu_item/service; ignored for product/inventory_item", () => {
  const mk = (kind: string) => parse(`kind,name,sku,barcode,description,price,publish\n${kind},Widget,S1,,Long enough description,1.00,maybe\n`, { ...baseMap(), publish: "publish" });
  const menu = mk("menu_item");
  const service = mk("service");
  const product = mk("product");
  const inv = mk("inventory_item");

  assert.ok(menu.errors.some((e) => e.code === "pos_import_bad_publish"));
  assert.ok(service.errors.some((e) => e.code === "pos_import_bad_publish"));
  assert.ok(!product.errors.some((e) => e.code === "pos_import_bad_publish"));
  assert.ok(!inv.errors.some((e) => e.code === "pos_import_bad_publish"));
  assert.equal(product.rows[0].normalized.publish, "");
  assert.equal(inv.rows[0].normalized.publish, "");
});

test("drift: parser lists match migration 290 normalized keys and validation lists", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const sqlPath = path.resolve(here, "../../../db/migration_290_pos_import_commit.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  assertPosImport290ListsMatch(sql);
});

test("drift extraction fails on deliberately altered SQL (item_type mutated)", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const sqlPath = path.resolve(here, "../../../db/migration_290_pos_import_commit.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  const altered = sql.replace("'spare_part'", "'space_part'");
  assert.notEqual(altered, sql, "test setup: altered SQL should differ");
  const lists = extractPosImport290Lists(altered);
  // Extraction itself should reflect the mutation.
  assert.ok(lists.itemTypes.includes("space_part"));
  assert.ok(!lists.itemTypes.includes("spare_part"));
  // Comparison against exported constant must fail.
  assert.throws(
    () => assertPosImport290ListsMatch(altered),
    /drift: ALLOWED_ITEM_TYPES mismatch vs db\/migration_290_pos_import_commit\.sql:568/
  );
  // Sanity: real SQL still matches exported constants.
  assert.deepEqual(extractPosImport290Lists(sql).itemTypes, [...ALLOWED_ITEM_TYPES]);
  assert.deepEqual([...ALLOWED_ROW_KINDS].sort(), ["inventory_item","menu_item","product","service"].sort());
  assert.deepEqual([...PRICE_TYPES], ["one_time","subscription"]);
  assert.deepEqual([...BOOKING_MODES], ["timed","date_only"]);
  assert.deepEqual([...PUBLISH_VALUES], ["true","1","yes","false","0","no"]);
});
