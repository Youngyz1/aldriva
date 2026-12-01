import { requireAdmin } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import VisitorGuidesClient, { type VisitorGuideRow } from "./VisitorGuidesClient";

export default async function AdminVisitorGuidesPage() {
  await requireAdmin();

  const admin = createSupabaseAdmin();
  const { data } = await admin
    .from("visitor_guides")
    .select(
      "id, slug, category, status, title_en, body_en, keywords_en, title_fr, body_fr, keywords_fr, sort_order, updated_by, published_at, created_at, updated_at"
    )
    .order("sort_order", { ascending: true })
    .order("updated_at", { ascending: false });

  return <VisitorGuidesClient initialGuides={(data ?? []) as VisitorGuideRow[]} />;
}
