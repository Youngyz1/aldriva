import type { PosCatalogItem } from "./types.ts";

export function mergeCatalogPage(
  existing: PosCatalogItem[],
  incoming: PosCatalogItem[],
): PosCatalogItem[] {
  const seen = new Set<string>();
  const out: PosCatalogItem[] = [];
  for (const item of existing) {
    if (seen.has(item.itemId)) continue;
    seen.add(item.itemId);
    out.push(item);
  }
  for (const item of incoming) {
    if (seen.has(item.itemId)) continue;
    seen.add(item.itemId);
    out.push(item);
  }
  return out;
}
