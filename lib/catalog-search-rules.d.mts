export type CatalogSection = "services" | "products" | "menu";
export type CatalogSearchParams = { q: string; city: string; category: string; page: number };
export type CatalogHiddenParam = { name: string; value: string };

export const CATALOG_SEARCH_PAGE_SIZE: 24;
export const CATALOG_SEARCH_MAX_PAGES: 2;
export const CATALOG_SEARCH_ITEM_LIMIT: 48;

export function parseCatalogSectionParams(params: unknown, section: CatalogSection): CatalogSearchParams;
export function matchesCatalogSearch(query: unknown, fields: unknown): boolean;
export function catalogValuesEqual(left: unknown, right: unknown): boolean;
export function uniqueCatalogValues(values: unknown): string[];
export function getCatalogHiddenParams(params: unknown, currentSection: CatalogSection | "rentals"): CatalogHiddenParam[];
export function appendCatalogParamsToHref(href: string, params: CatalogHiddenParam[], anchor?: string): string;
export function serializeCatalogSearchParams(
  params: unknown,
  section: CatalogSection,
  values?: Partial<CatalogSearchParams>,
  options?: { pathname?: string; anchor?: string },
): string;
export function paginateCatalogResults<T>(items: readonly T[], page: number): {
  items: T[]; totalCount: number; page: number; totalPages: number;
};
export function buildCatalogPageHref(
  params: unknown,
  section: CatalogSection,
  values: Partial<CatalogSearchParams>,
  page: number,
  options?: { pathname?: string; anchor?: string },
): string;
