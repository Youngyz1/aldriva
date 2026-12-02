import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, isAdmin } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { validateVisitorGuideInput } from "@/lib/visitor-assistant/guide-admin";
import { isAllowedRequestOrigin } from "@/lib/visitor-assistant/origin";

const GUIDE_SELECT_COLS =
  "id, slug, category, status, title_en, body_en, keywords_en, title_fr, body_fr, keywords_fr, sort_order, updated_by, published_at, created_at, updated_at";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, context: RouteContext) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAllowedRequestOrigin(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await context.params;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ error: "Invalid guide ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const admin = createSupabaseAdmin();
  const { data: existing, error: fetchError } = await admin
    .from("visitor_guides")
    .select(GUIDE_SELECT_COLS)
    .eq("id", id)
    .maybeSingle();

  if (fetchError) {
    console.error("[admin/visitor-guides/[id]] fetch failed");
    return NextResponse.json({ error: "Unable to load guide." }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: "Guide not found." }, { status: 404 });
  }

  const bodyRecord = body as Record<string, unknown>;
  const mergedInput = {
    slug: bodyRecord.slug ?? existing.slug,
    category: bodyRecord.category ?? existing.category,
    status: bodyRecord.status ?? existing.status,
    title_en: bodyRecord.title_en ?? existing.title_en,
    body_en: bodyRecord.body_en ?? existing.body_en,
    keywords_en: bodyRecord.keywords_en ?? existing.keywords_en ?? [],
    title_fr: bodyRecord.title_fr ?? existing.title_fr,
    body_fr: bodyRecord.body_fr ?? existing.body_fr,
    keywords_fr: bodyRecord.keywords_fr ?? existing.keywords_fr ?? [],
    sort_order: bodyRecord.sort_order ?? existing.sort_order ?? 0,
  };

  // Validate unknown fields on the raw body too
  for (const key of Object.keys(bodyRecord)) {
    if (
      ![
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
      ].includes(key)
    ) {
      return NextResponse.json(
        { error: "Validation failed.", errors: { [key]: `Field "${key}" is not allowed.` } },
        { status: 400 }
      );
    }
  }

  const validated = validateVisitorGuideInput(mergedInput);
  if (!validated.ok) {
    return NextResponse.json(
      { error: "Validation failed.", errors: validated.errors },
      { status: 400 }
    );
  }

  if (validated.data.slug !== existing.slug) {
    const { data: conflict } = await admin
      .from("visitor_guides")
      .select("id")
      .eq("slug", validated.data.slug)
      .neq("id", id)
      .maybeSingle();
    if (conflict) {
      return NextResponse.json(
        { error: "A guide with this slug already exists." },
        { status: 409 }
      );
    }
  }

  const now = new Date().toISOString();
  let nextPublishedAt: string | null = existing.published_at ?? null;
  if (validated.data.status === "published" && existing.status !== "published") {
    nextPublishedAt = now;
  } else if (validated.data.status === "draft") {
    nextPublishedAt = null;
  }

  const { data: updated, error: updateError } = await admin
    .from("visitor_guides")
    .update({
      ...validated.data,
      updated_by: user.id,
      published_at: nextPublishedAt,
      updated_at: now,
    })
    .eq("id", id)
    .select(GUIDE_SELECT_COLS)
    .single();

  if (updateError) {
    console.error("[admin/visitor-guides/[id]] update failed");
    return NextResponse.json({ error: "Unable to update guide." }, { status: 500 });
  }

  return NextResponse.json({ guide: updated, warnings: validated.warnings });
}
