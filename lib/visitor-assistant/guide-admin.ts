export const GUIDE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const GUIDE_MIN_SLUG = 2;
export const GUIDE_MAX_SLUG = 80;
export const GUIDE_MAX_CATEGORY = 50;
export const GUIDE_MAX_TITLE = 180;
export const GUIDE_MAX_BODY = 10000;
export const GUIDE_MAX_KEYWORDS = 20;
export const GUIDE_MAX_KEYWORD_LEN = 50;

export type VisitorGuideStatus = "draft" | "published";

export interface VisitorGuideInput {
  slug: string;
  category: string;
  status: VisitorGuideStatus;
  title_en: string;
  body_en: string;
  keywords_en: string[];
  title_fr: string;
  body_fr: string;
  keywords_fr: string[];
  sort_order: number;
}

const ALLOWED_GUIDE_FIELDS = new Set([
  "slug",
  "category",
  "status",
  "title_en",
  "body_en",
  "keywords_en",
  "title_fr",
  "body_fr",
  "keywords_fr",
  "sort_order",
]);

const FEE_OR_PRICE_WARNING_RE =
  /(?:[$€£]\s*\d|\d+(?:[.,]\d+)?\s*(?:\$|€|£|usd|eur|cad|gbp|%)|\b(?:percent|percentage|pourcent|pourcentage)\b)/i;

export function detectGuideFeeWarnings(input: {
  title_en?: string;
  body_en?: string;
  title_fr?: string;
  body_fr?: string;
}): string[] {
  const warnings: string[] = [];
  const checks: Array<[string, string | undefined]> = [
    ["English title", input.title_en],
    ["English body", input.body_en],
    ["French title", input.title_fr],
    ["French body", input.body_fr],
  ];

  for (const [label, text] of checks) {
    if (text && FEE_OR_PRICE_WARNING_RE.test(text)) {
      warnings.push(
        `${label} contains currency amounts or percentages. The Visitor Assistant never quotes fees or prices.`
      );
    }
  }
  return warnings;
}

function normalizeKeywords(raw: unknown): { ok: true; value: string[] } | { ok: false } {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > GUIDE_MAX_KEYWORDS) return { ok: false };
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return { ok: false };
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > GUIDE_MAX_KEYWORD_LEN) return { ok: false };
    out.push(trimmed);
  }
  return { ok: true, value: out };
}

export function validateVisitorGuideInput(
  raw: unknown
):
  | { ok: true; data: VisitorGuideInput; warnings: string[] }
  | { ok: false; errors: Record<string, string> } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: { _form: "Invalid payload." } };
  }

  const obj = raw as Record<string, unknown>;
  const errors: Record<string, string> = {};

  for (const key of Object.keys(obj)) {
    if (!ALLOWED_GUIDE_FIELDS.has(key)) {
      errors[key] = `Field "${key}" is not allowed.`;
    }
  }

  const slug = typeof obj.slug === "string" ? obj.slug.trim().toLowerCase() : "";
  if (
    slug.length < GUIDE_MIN_SLUG ||
    slug.length > GUIDE_MAX_SLUG ||
    !GUIDE_SLUG_RE.test(slug)
  ) {
    errors.slug = "Slug must be 2–80 lowercase letters, numbers, or hyphens.";
  }

  const category = typeof obj.category === "string" ? obj.category.trim().toLowerCase() : "";
  if (!category || category.length > GUIDE_MAX_CATEGORY) {
    errors.category = "Category must be 1–50 characters.";
  }

  const statusRaw = obj.status ?? "draft";
  if (statusRaw !== "draft" && statusRaw !== "published") {
    errors.status = "Status must be 'draft' or 'published'.";
  }
  const status: VisitorGuideStatus = statusRaw === "published" ? "published" : "draft";

  const titleEn = typeof obj.title_en === "string" ? obj.title_en.trim() : "";
  const bodyEn = typeof obj.body_en === "string" ? obj.body_en.trim() : "";
  const titleFr = typeof obj.title_fr === "string" ? obj.title_fr.trim() : "";
  const bodyFr = typeof obj.body_fr === "string" ? obj.body_fr.trim() : "";

  if (titleEn.length > GUIDE_MAX_TITLE) errors.title_en = "English title exceeds 180 characters.";
  if (bodyEn.length > GUIDE_MAX_BODY) errors.body_en = "English body exceeds 10,000 characters.";
  if (titleFr.length > GUIDE_MAX_TITLE) errors.title_fr = "French title exceeds 180 characters.";
  if (bodyFr.length > GUIDE_MAX_BODY) errors.body_fr = "French body exceeds 10,000 characters.";

  if (status === "published") {
    if (!titleEn) errors.title_en = "English title is required before publishing.";
    if (!bodyEn) errors.body_en = "English body is required before publishing.";
    if (!titleFr) errors.title_fr = "French title is required before publishing.";
    if (!bodyFr) errors.body_fr = "French body is required before publishing.";
  } else {
    // Drafts still need at least one title so the admin list has a label
    if (!titleEn && !titleFr) {
      errors.title_en = "Provide at least an English or French title.";
    }
  }

  const kwEn = normalizeKeywords(obj.keywords_en);
  if (!kwEn.ok) errors.keywords_en = "English keywords must be at most 20 short strings.";
  const kwFr = normalizeKeywords(obj.keywords_fr);
  if (!kwFr.ok) errors.keywords_fr = "French keywords must be at most 20 short strings.";

  let sortOrder = 0;
  if (obj.sort_order !== undefined) {
    if (
      typeof obj.sort_order !== "number" ||
      !Number.isInteger(obj.sort_order) ||
      obj.sort_order < -1000 ||
      obj.sort_order > 10000
    ) {
      errors.sort_order = "Sort order must be an integer between -1000 and 10000.";
    } else {
      sortOrder = obj.sort_order;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  const data: VisitorGuideInput = {
    slug,
    category,
    status,
    title_en: titleEn,
    body_en: bodyEn,
    keywords_en: kwEn.ok ? kwEn.value : [],
    title_fr: titleFr,
    body_fr: bodyFr,
    keywords_fr: kwFr.ok ? kwFr.value : [],
    sort_order: sortOrder,
  };

  return {
    ok: true,
    data,
    warnings: detectGuideFeeWarnings(data),
  };
}
