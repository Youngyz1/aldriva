import assert from "node:assert/strict";
import test from "node:test";

import { inspectCsvHeaders, parseCsv } from "../csv-import.ts";

function parseRefusal(input: string | Uint8Array) {
  const res = parseCsv(input, { headerMapping: { row_kind: "row_kind", name: "name", sku: "sku" }, currency: "USD" });
  return res.refused ? res.refusal?.code : null;
}

function inspectRefusal(input: string | Uint8Array) {
  const res = inspectCsvHeaders(input);
  return res.refused ? res.refusal.code : null;
}

test("inspectCsvHeaders has parity with parseCsv refusal codes for header/format checks", () => {
  const cases: Array<{ name: string; input: string | Uint8Array; expected: string | null }> = [
    { name: "bad delimiter", input: "name;sku\nA;1\n", expected: "csv_bad_delimiter" },
    { name: "binary", input: new Uint8Array([0x00, 0x01, 0x02, 0x03]), expected: "csv_binary_file" },
    { name: "bad encoding", input: new Uint8Array([0xff, 0xfe, 0xff]), expected: "csv_bad_encoding" },
    { name: "duplicate header", input: "name,Name,sku\nA,B,C\n", expected: "csv_duplicate_header" },
    { name: "BOM header accepted", input: "\uFEFFrow_kind,name,sku\nproduct,Widget,SKU1\n", expected: null },
    { name: "quoted newline in header accepted", input: '"row\nkind",name,sku\nproduct,Widget,SKU1\n', expected: null },
  ];

  for (const c of cases) {
    assert.equal(inspectRefusal(c.input), c.expected, `inspect ${c.name}`);
    assert.equal(parseRefusal(c.input), c.expected, `parse ${c.name}`);
  }
});
