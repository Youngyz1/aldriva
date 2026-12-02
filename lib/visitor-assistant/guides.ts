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

/**
 * Searches only `status = 'published'` rows in `public.visitor_guides` via the
 * admin client (table has no direct anon/authenticated access).
 * Supports English (`english` FTS) and French (`french` FTS) with ILIKE fallback.
 */
export async function searchVisitorGuides(
  query: string,
  locale: VisitorLocale,
  limit = 4
): Promise<PublicVisitorGuide[]> {
  const cleaned = (query ?? "").trim();
  const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? Math.floor(limit) : 4, 1), 6);
  if (!cleaned) return [];

  const tsvColumn = locale === "fr" ? "search_tsv_fr" : "search_tsv_en";
  const titleColumn = locale === "fr" ? "title_fr" : "title_en";
  const bodyColumn = locale === "fr" ? "body_fr" : "body_en";
  const ftsConfig = locale === "fr" ? "french" : "english";

  try {
    const admin = createSupabaseAdmin();
    const { data, error } = await admin
      .from("visitor_guides")
      .select("slug, category, title_en, body_en, title_fr, body_fr")
      .eq("status", "published")
      .textSearch(tsvColumn, cleaned, { type: "websearch", config: ftsConfig })
      .order("sort_order", { ascending: true })
      .limit(safeLimit);

    if (!error && Array.isArray(data) && data.length > 0) {
      return (data as GuideRow[]).map((row) => mapGuideRow(row, locale));
    }

    // Fallback: safe ILIKE substring match on title/body for short or partial terms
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

    return (fallbackData as GuideRow[]).map((row) => mapGuideRow(row, locale));
  } catch {
    return [];
  }
}
