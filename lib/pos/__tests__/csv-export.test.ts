import assert from "node:assert/strict";
import test from "node:test";

import { encodeCsv, encodeCsvField } from "../csv-export.ts";
import { POS_IMPORT_NORMALIZED_KEYS, parseCsv } from "../csv-import.ts";

test("encodeCsvField applies csvSafeCell first then quotes when needed", () => {
  assert.equal(encodeCsvField("plain"), "plain");
  assert.equal(encodeCsvField("a,b"), '"a,b"');
  assert.equal(encodeCsvField('a"b'), '"a""b"');
  assert.equal(encodeCsvField("a\nb"), '"a\nb"');
  assert.equal(encodeCsvField("a\r\nb"), '"a\r\nb"');
  assert.equal(encodeCsvField("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(encodeCsvField("+1"), "'+1");
  assert.equal(encodeCsvField("-1"), "'-1");
  assert.equal(encodeCsvField("@foo"), "'@foo");
  assert.equal(encodeCsvField("=1,2"), '"\'=1,2"');
  assert.equal(encodeCsvField('=1"2'), "\"'=1\"\"2\"");
});

test("encodeCsv encodes rows with proper quoting", () => {
  const csv = encodeCsv([["a", "b,c", 'd"e'], ["1", "2", "3"]]);
  assert.equal(csv, 'a,"b,c","d""e"\n1,2,3\n');
});

test("template built from POS_IMPORT_NORMALIZED_KEYS has 18 fields and parses", () => {
  const header = [...POS_IMPORT_NORMALIZED_KEYS];
  const product: Record<string, string> = {};
  for (const k of header) product[k] = "";
  Object.assign(product, {
    row_kind: "product",
    name: "Example product",
    sku: "SKU-001",
    description: "Example product description for import template.",
    category: "General",
    unit: "each",
    item_type: "product",
    cost_price: "10.00",
    selling_price: "15.00",
    min_stock: "5",
    reorder_quantity: "10",
    opening_stock: "1",
    price_type: "one_time",
    publish: "0",
  });
  const service: Record<string, string> = {};
  for (const k of header) service[k] = "";
  Object.assign(service, {
    row_kind: "service",
    name: "Example service",
    sku: "SRV-001",
    description: "Example service description for import template.",
    category: "Services",
    item_type: "service",
    selling_price: "25.00",
    price_type: "one_time",
    publish: "0",
  });
  const row = (obj: Record<string, string>) => header.map((k) => obj[k] ?? "");
  const csv = encodeCsv([header, row(product), row(service)]);
  const lines = csv.trimEnd().split("\n");
  assert.equal(lines.length, 3);
  const identity = Object.fromEntries(header.map((k) => [k, k])) as any;
  const parsed = parseCsv(csv, { headerMapping: identity, currency: "USD" });
  assert.equal(parsed.refused, false);
  if (!parsed.refused) {
    assert.equal(parsed.rows.length, 2);
    assert.equal(Object.keys(parsed.rows[0].raw).length, 18);
    assert.equal(Object.keys(parsed.rows[1].raw).length, 18);
    assert.equal(header.length, 18);
    const productErrors = parsed.errors.filter((e) => e.row_number === 2 && e.severity === "error");
    assert.equal(productErrors.length, 0);
  }
});
