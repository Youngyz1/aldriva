import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, isAdmin } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { validateVisitorGuideInput } from "@/lib/visitor-assistant/guide-admin";
import { isAllowedRequestOrigin } from "@/lib/visitor-assistant/origin";

const GUIDE_SELECT_COLS =
  "id, slug, category, status, title_en, body_en, keywords_en, title_fr, body_fr, keywords_fr, sort_order, updated_by, published_at, created_at, updated_at";

export async function GET() {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("visitor_guides")
    .select(GUIDE_SELECT_COLS)
    .order("sort_order", { ascending: true })
    .order("updated_at", { ascending: false });

  if (error) {
    console.error("[admin/visitor-guides] list failed");
    return NextResponse.json({ error: "Unable to load guides." }, { status: 500 });
  }

  return NextResponse.json({ guides: data ?? [] });
}

export async function POST(req: NextRequest) {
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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const validated = validateVisitorGuideInput(body);
  if (!validated.ok) {
    return NextResponse.json(
      { error: "Validation failed.", errors: validated.errors },
      { status: 400 }
    );
  }

  const admin = createSupabaseAdmin();
  const { data: existingSlug } = await admin
    .from("visitor_guides")
    .select("id")
    .eq("slug", validated.data.slug)
    .maybeSingle();

  if (existingSlug) {
    return NextResponse.json(
      { error: "A guide with this slug already exists." },
      { status: 409 }
    );
  }

  const now = new Date().toISOString();
  const { data, error } = await admin
    .from("visitor_guides")
    .insert({
      ...validated.data,
      updated_by: user.id,
      published_at: validated.data.status === "published" ? now : null,
      updated_at: now,
    })
    .select(GUIDE_SELECT_COLS)
    .single();

  if (error) {
    console.error("[admin/visitor-guides] create failed");
    return NextResponse.json({ error: "Unable to create guide." }, { status: 500 });
  }

  return NextResponse.json(
    { guide: data, warnings: validated.warnings },
    { status: 201 }
  );
}
