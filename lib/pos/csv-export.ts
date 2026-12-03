import { csvSafeCell } from "./csv-import.ts";

/** CSV field encoder: apply csvSafeCell first, then quote when field contains comma, double quote, CR or LF. Inner quotes doubled. */
export function encodeCsvField(value: unknown): string {
  const safe = csvSafeCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function encodeCsvRow(fields: unknown[]): string {
  return fields.map(encodeCsvField).join(",");
}

export function encodeCsv(rows: unknown[][]): string {
  return rows.map(encodeCsvRow).join("\n") + "\n";
}
