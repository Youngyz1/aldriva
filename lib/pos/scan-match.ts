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

export type StaffLandingInput = {
  activeRoleNames: string[];
  hasWaitingRentalAssignment: boolean;
};

// Cashier-only POS landing: sole active role is Cashier and no rental assignment waiting.
export function isCashierOnlyPosLanding(input: StaffLandingInput): boolean {
  const names = input.activeRoleNames.map((n) => n.trim().toLowerCase()).filter((n) => n.length > 0);
  return names.length === 1 && names[0] === "cashier" && !input.hasWaitingRentalAssignment;
}
