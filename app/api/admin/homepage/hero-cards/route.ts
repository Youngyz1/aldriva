import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { isAdmin } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { HeroCardKind } from "@/lib/homepage-hero-cards";
import { isValidHomepageHeroUrl } from "@/lib/homepage-hero-card-eligibility.mjs";

const validKinds = new Set<HeroCardKind>(["media", "event", "fundraiser", "business"]);

export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const admin = createSupabaseAdmin();
  const { data, error } = await admin.from("homepage_hero_cards").select("*").order("slot", { ascending: true });
  if (error) return NextResponse.json({ error: "Homepage hero cards are unavailable. Apply the reviewed migration first." }, { status: 503 });
  return NextResponse.json({ cards: data ?? [] });
}

export async function PUT(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const slot = Number(body.slot);
    const kind = body.kind as HeroCardKind;
    const fields = ["title_en", "title_fr", "alt_text_en", "alt_text_fr"] as const;
    if (!Number.isInteger(slot) || slot < 1 || slot > 10 || !validKinds.has(kind)) {
      return NextResponse.json({ error: "Choose a slot from 1 to 10 and a supported card type." }, { status: 400 });
    }
    if (fields.some((field) => typeof body[field] !== "string" || !(body[field] as string).trim())) {
      return NextResponse.json({ error: "English and French titles and alt text are required." }, { status: 400 });
    }
    if (!isValidHomepageHeroUrl(body.poster_url) || !isValidHomepageHeroUrl(body.link_url)) {
      return NextResponse.json({ error: "Use root-relative paths or HTTPS URLs without whitespace, control characters, or backslashes." }, { status: 400 });
    }
    if (body.video_url !== null && body.video_url !== undefined && !isValidHomepageHeroUrl(body.video_url)) {
      return NextResponse.json({ error: "Video must be a root-relative path or HTTPS URL without whitespace, control characters, or backslashes." }, { status: 400 });
    }
    const recordId = kind === "media" ? null : typeof body.record_id === "string" ? body.record_id : null;
    if (kind !== "media" && !recordId) return NextResponse.json({ error: "Select an eligible live record." }, { status: 400 });

    const admin = createSupabaseAdmin();
    if (recordId && !await isEligibleTarget(admin, kind, recordId)) {
      return NextResponse.json({ error: "That record is no longer eligible for the homepage." }, { status: 400 });
    }
    const row = {
      slot,
      kind,
      record_id: recordId,
      title_en: String(body.title_en).trim(),
      title_fr: String(body.title_fr).trim(),
      alt_text_en: String(body.alt_text_en).trim(),
      alt_text_fr: String(body.alt_text_fr).trim(),
      poster_url: String(body.poster_url).trim(),
      video_url: body.video_url ? String(body.video_url).trim() : null,
      link_url: String(body.link_url).trim(),
      is_active: body.is_active === true,
      starts_at: body.starts_at ? new Date(String(body.starts_at)).toISOString() : null,
      ends_at: body.ends_at ? new Date(String(body.ends_at)).toISOString() : null,
    };
    if (row.starts_at && row.ends_at && new Date(row.ends_at) <= new Date(row.starts_at)) {
      return NextResponse.json({ error: "End date must be after start date." }, { status: 400 });
    }
    const { data, error } = await admin.from("homepage_hero_cards").upsert(row, { onConflict: "slot" }).select("*").single();
    if (error) return NextResponse.json({ error: "Could not save the homepage card." }, { status: 500 });
    revalidateTag("homepage-hero-cards", { expire: 0 });
    return NextResponse.json({ card: data });
  } catch {
    return NextResponse.json({ error: "Invalid card data." }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const slot = Number(new URL(request.url).searchParams.get("slot"));
  if (!Number.isInteger(slot) || slot < 1 || slot > 10) return NextResponse.json({ error: "Invalid slot." }, { status: 400 });
  const admin = createSupabaseAdmin();
  const { error } = await admin.from("homepage_hero_cards").delete().eq("slot", slot);
  if (error) return NextResponse.json({ error: "Could not clear this slot." }, { status: 500 });
  revalidateTag("homepage-hero-cards", { expire: 0 });
  return NextResponse.json({ success: true });
}

async function isEligibleTarget(admin: ReturnType<typeof createSupabaseAdmin>, kind: HeroCardKind, id: string) {
  if (kind === "event") {
    const { data, error } = await admin.from("events").select("id")
      .eq("id", id).eq("visibility", "public").eq("status", "approved")
      .is("deleted_at", null).gte("event_date", new Date().toISOString()).maybeSingle();
    return !error && !!data;
  }
  if (kind === "fundraiser") {
    const { data, error } = await admin.from("fundraisers").select("id")
      .eq("id", id).eq("status", "published").is("deleted_at", null).maybeSingle();
    return !error && !!data;
  }
  if (kind === "business") {
    const { data, error } = await admin.from("businesses").select("id")
      .eq("id", id).eq("status", "active").eq("is_flagged", false).maybeSingle();
    return !error && !!data;
  }
  return kind === "media";
}
