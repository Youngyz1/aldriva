export const POS_IMPORT_ROW_STATUSES = ["pending", "valid", "warning", "draft_incomplete", "error"] as const;
export type PosImportRowStatus = typeof POS_IMPORT_ROW_STATUSES[number];

export function pageRanges(total: number, pageSize: number): Array<{ from: number; to: number }> {
  if (!Number.isInteger(total) || total < 0) throw new Error("bad_total");
  if (!Number.isInteger(pageSize) || pageSize <= 0) throw new Error("bad_page_size");
  const ranges: Array<{ from: number; to: number }> = [];
  for (let from = 0; from < total; from += pageSize) {
    ranges.push({ from, to: Math.min(from + pageSize - 1, total - 1) });
  }
  return ranges;
}

export function pageOffsets(pageSize: number, maxPages = 1000): number[] {
  if (!Number.isInteger(pageSize) || pageSize <= 0) throw new Error("bad_page_size");
  const offsets: number[] = [];
  for (let i = 0; i < maxPages; i += 1) offsets.push(i * pageSize);
  return offsets;
}
