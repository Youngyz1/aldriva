import type { PosCatalogItem } from "./types";

export type ScanMatchResult =
  | { kind: "exact"; item: PosCatalogItem }
  | { kind: "none" }
  | { kind: "multiple" };

/**
 * Pick the exact barcode/SKU match from catalog results.
 * "Exact" means the scanned code equals the item's barcode or SKU
 * (case-insensitive, trimmed). Anything else is not a match.
 */
export function resolveScanMatch(items: PosCatalogItem[], scannedCode: string): ScanMatchResult {
  const needle = scannedCode.trim().toLowerCase();
  if (!needle) return { kind: "none" };
  const exact = items.filter((it) => {
    const barcode = (it.barcode ?? "").trim().toLowerCase();
    const sku = (it.sku ?? "").trim().toLowerCase();
    return (barcode.length > 0 && barcode === needle) || (sku.length > 0 && sku === needle);
  });
  if (exact.length === 1) return { kind: "exact", item: exact[0] };
  if (exact.length > 1) return { kind: "multiple" };
  return { kind: "none" };
}

export function isCashierOnlyLanding(input: { canViewPos: boolean; canViewRoles: boolean }): boolean {
  return input.canViewPos && !input.canViewRoles;
}
