import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { VisitorLocale } from "./types";

export interface PublicVisitorGuide {
  slug: string;
  category: string;
  title: string;
  body: string;
}

interface GuideRow {
  slug: string;
  category: string;
  status?: string;
  title_en: string;
  body_en: string;
  title_fr: string;
  body_fr: string;
}

function mapGuideRow(row: GuideRow, locale: VisitorLocale): PublicVisitorGuide {
  return {
    slug: row.slug,
    category: row.category,
    title: locale === "fr" ? row.title_fr : row.title_en,
    body: locale === "fr" ? row.body_fr : row.body_en,
  };
}

async function queryGuidesForLocaleColumn(
  admin: ReturnType<typeof createSupabaseAdmin>,
  cleaned: string,
  searchLocale: VisitorLocale,
  outputLocale: VisitorLocale,
  safeLimit: number
): Promise<PublicVisitorGuide[]> {
  const tsvColumn = searchLocale === "fr" ? "search_tsv_fr" : "search_tsv_en";
  const titleColumn = searchLocale === "fr" ? "title_fr" : "title_en";
  const bodyColumn = searchLocale === "fr" ? "body_fr" : "body_en";
  const ftsConfig = searchLocale === "fr" ? "french" : "english";

  const { data, error } = await admin
    .from("visitor_guides")
    .select("slug, category, title_en, body_en, title_fr, body_fr")
    .eq("status", "published")
    .textSearch(tsvColumn, cleaned, { type: "websearch", config: ftsConfig })
    .order("sort_order", { ascending: true })
    .limit(safeLimit);

  if (!error && Array.isArray(data) && data.length > 0) {
    return (data as GuideRow[]).map((row) => mapGuideRow(row, outputLocale));
  }

  const term = cleaned.replace(/[%_,]/g, " ").trim().slice(0, 80);
  if (!term) return [];

  const { data: fallbackData, error: fallbackError } = await admin
    .from("visitor_guides")
    .select("slug, category, title_en, body_en, title_fr, body_fr")
    .eq("status", "published")
    .or(`${titleColumn}.ilike.%${term}%,${bodyColumn}.ilike.%${term}%`)
    .order("sort_order", { ascending: true })
    .limit(safeLimit);

  if (fallbackError || !Array.isArray(fallbackData)) {
    return [];
  }

  return (fallbackData as GuideRow[]).map((row) => mapGuideRow(row, outputLocale));
}

/**
 * Searches only `status = 'published'` rows in `public.visitor_guides` via the
 * admin client (table has no direct anon/authenticated access).
 * Supports English (`english` FTS) and French (`french` FTS) with ILIKE fallback
 * and cross-language fallback so French queries on English pages still match.
 */
export async function searchVisitorGuides(
  query: string,
  locale: VisitorLocale,
  limit = 4
): Promise<PublicVisitorGuide[]> {
  const cleaned = (query ?? "").trim();
  const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? Math.floor(limit) : 4, 1), 6);
  if (!cleaned) return [];

  try {
    const admin = createSupabaseAdmin();
    const primary = await queryGuidesForLocaleColumn(admin, cleaned, locale, locale, safeLimit);
    if (primary.length > 0) return primary;

    const otherLocale: VisitorLocale = locale === "fr" ? "en" : "fr";
    return await queryGuidesForLocaleColumn(admin, cleaned, otherLocale, locale, safeLimit);
  } catch {
    return [];
  }
}
