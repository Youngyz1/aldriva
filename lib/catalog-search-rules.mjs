import { normalizeRentalSearchText } from "./rental-search-rules.mjs";

export const CATALOG_SEARCH_PAGE_SIZE = 24;
export const CATALOG_SEARCH_MAX_PAGES = 2;
export const CATALOG_SEARCH_ITEM_LIMIT = CATALOG_SEARCH_PAGE_SIZE * CATALOG_SEARCH_MAX_PAGES;

const SECTION_KEYS = {
  services: { q: "svc_q", city: "svc_city", page: "svc_page" },
  products: { q: "prd_q", category: "prd_category", page: "prd_page" },
  menu: { q: "menu_q", category: "menu_category", page: "menu_page" },
};

const SECTION_PREFIXES = { services: "svc_", products: "prd_", menu: "menu_" };
const RENTAL_PARAM_KEYS = new Set(["city", "start", "end", "category", "make", "transmission", "seats", "q", "page"]);
const CATALOG_PARAM_KEYS = new Set(Object.values(SECTION_KEYS).flatMap((keys) => Object.values(keys)));
const KNOWN_PARAM_KEYS = new Set([...RENTAL_PARAM_KEYS, ...CATALOG_PARAM_KEYS]);

function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function scalar(source, key) {
  return typeof source[key] === "string" ? source[key] : "";
}

function boundedText(value, maxLength) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.length <= maxLength ? trimmed : "";
}

function parsePage(value) {
  if (!/^\d+$/.test(value)) return 1;
  const page = Number(value);
  if (!Number.isFinite(page) || page < 1) return 1;
  return Math.min(page, CATALOG_SEARCH_MAX_PAGES);
}

function entriesOf(value) {
  try {
    if (value instanceof URLSearchParams) return [...value.entries()];
    if (typeof value === "string") return [...new URLSearchParams(value.replace(/^\?/, "")).entries()];
    const entries = [];
    for (const [name, raw] of Object.entries(asRecord(value))) {
      for (const item of Array.isArray(raw) ? raw : [raw]) {
        if (typeof item === "string") entries.push([name, item]);
      }
    }
    return entries;
  } catch {
    return [];
  }
}

export function parseCatalogSectionParams(params, section) {
  try {
    const keys = SECTION_KEYS[section];
    if (!keys) return { q: "", city: "", category: "", page: 1 };
    const source = asRecord(params);
    const rawPage = scalar(source, keys.page);
    return {
      q: boundedText(scalar(source, keys.q), 80),
      city: keys.city ? boundedText(scalar(source, keys.city), 120) : "",
      category: keys.category ? boundedText(scalar(source, keys.category), 120) : "",
      page: parsePage(rawPage || "1"),
    };
  } catch {
    return { q: "", city: "", category: "", page: 1 };
  }
}

export function matchesCatalogSearch(query, fields) {
  try {
    const terms = normalizeRentalSearchText(query).split(/\s+/).filter(Boolean);
    if (!terms.length) return true;
    const haystack = (Array.isArray(fields) ? fields : [fields])
      .filter((value) => typeof value === "string")
      .map((value) => normalizeRentalSearchText(value))
      .join(" ");
    return terms.every((term) => haystack.includes(term));
  } catch {
    return false;
  }
}

export function catalogValuesEqual(left, right) {
  try {
    const leftWords = normalizeRentalSearchText(left).split(/\s+/).filter(Boolean);
    const rightWords = normalizeRentalSearchText(right).split(/\s+/).filter(Boolean);
    return leftWords.length > 0 && leftWords.length === rightWords.length &&
      leftWords.every((word, index) => word === rightWords[index]);
  } catch {
    return false;
  }
}

export function uniqueCatalogValues(values) {
  const seen = new Set();
  const result = [];
  for (const value of Array.isArray(values) ? values : []) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > 120) continue;
    const displayValue = value.trim();
    const key = normalizeRentalSearchText(displayValue).split(/\s+/).filter(Boolean).join(" ");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(displayValue);
  }
  return result;
}

export function getCatalogHiddenParams(params, currentSection) {
  const prefix = SECTION_PREFIXES[currentSection];
  return entriesOf(params)
    .filter(([name]) => KNOWN_PARAM_KEYS.has(name) &&
      (currentSection === "rentals" ? !RENTAL_PARAM_KEYS.has(name) : (!prefix || !name.startsWith(prefix))))
    .map(([name, value]) => ({ name, value }));
}

export function appendCatalogParamsToHref(href, params, anchor) {
  try {
    const source = typeof href === "string" ? href : "";
    const hashIndex = source.indexOf("#");
    const pathAndQuery = hashIndex < 0 ? source : source.slice(0, hashIndex);
    const existingAnchor = hashIndex < 0 ? "" : source.slice(hashIndex + 1);
    const queryIndex = pathAndQuery.indexOf("?");
    const pathname = queryIndex < 0 ? pathAndQuery : pathAndQuery.slice(0, queryIndex);
    const query = new URLSearchParams(queryIndex < 0 ? "" : pathAndQuery.slice(queryIndex + 1));
    for (const param of Array.isArray(params) ? params : []) {
      if (param && CATALOG_PARAM_KEYS.has(param.name) && typeof param.value === "string") {
        query.append(param.name, param.value);
      }
    }
    const search = query.toString();
    const targetAnchor = typeof anchor === "string" && anchor ? anchor.replace(/^#/, "") : existingAnchor;
    return `${pathname}${search ? `?${search}` : ""}${targetAnchor ? `#${targetAnchor}` : ""}` || "#";
  } catch {
    return typeof href === "string" ? href : "#";
  }
}

export function serializeCatalogSearchParams(params, section, values = {}, options = {}) {
  try {
    const prefix = SECTION_PREFIXES[section];
    const keys = SECTION_KEYS[section];
    const query = new URLSearchParams();
    for (const [name, value] of entriesOf(params)) {
      if (!KNOWN_PARAM_KEYS.has(name) || (prefix && name.startsWith(prefix))) continue;
      query.append(name, value);
    }

    if (keys) {
      const parsed = parseCatalogSectionParams({
        [keys.q]: values.q,
        ...(keys.city ? { [keys.city]: values.city } : {}),
        ...(keys.category ? { [keys.category]: values.category } : {}),
        [keys.page]: values.page === undefined ? "1" : String(values.page),
      }, section);
      if (parsed.q) query.set(keys.q, parsed.q);
      if (keys.city && parsed.city) query.set(keys.city, parsed.city);
      if (keys.category && parsed.category) query.set(keys.category, parsed.category);
      if (parsed.page > 1) query.set(keys.page, String(parsed.page));
      query.set("_catalog_section", section);
    }

    const pathname = typeof options.pathname === "string" ? options.pathname : "";
    const anchor = typeof options.anchor === "string" && options.anchor ? `#${options.anchor.replace(/^#/, "")}` : "";
    const search = query.toString();
    return `${pathname}${search ? `?${search}` : ""}${anchor}` || anchor || "?";
  } catch {
    const pathname = typeof options?.pathname === "string" ? options.pathname : "";
    const anchor = typeof options?.anchor === "string" && options.anchor ? `#${options.anchor.replace(/^#/, "")}` : "";
    return `${pathname}${anchor}` || anchor || "?";
  }
}

export function paginateCatalogResults(items, page) {
  const rows = Array.isArray(items) ? items : [];
  const limited = rows.slice(0, CATALOG_SEARCH_ITEM_LIMIT);
  const totalCount = rows.length;
  const totalPages = Math.max(1, Math.min(CATALOG_SEARCH_MAX_PAGES, Math.ceil(limited.length / CATALOG_SEARCH_PAGE_SIZE)));
  const currentPage = Math.min(Math.max(Number.isInteger(page) ? page : 1, 1), totalPages);
  const offset = (currentPage - 1) * CATALOG_SEARCH_PAGE_SIZE;
  return {
    items: limited.slice(offset, offset + CATALOG_SEARCH_PAGE_SIZE),
    totalCount,
    page: currentPage,
    totalPages,
  };
}

export function buildCatalogPageHref(params, section, values, page, options = {}) {
  return serializeCatalogSearchParams(params, section, { ...values, page }, options);
}
