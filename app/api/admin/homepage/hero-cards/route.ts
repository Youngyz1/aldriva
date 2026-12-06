import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { getCurrentUser, isAdmin } from "@/lib/auth";
import { invalidateHomepageHeroPublicStatusCache } from "@/lib/homepage-hero-cards";
import { cleanupHomepageHeroCardAssets, HomepageHeroLinkError, saveHomepageHeroLink, saveManualHomepageHeroCard } from "@/lib/homepage-hero-link-preview";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { enforcePublicMediaRateLimits } from "@/lib/media/upload-limits";
import { HeroLinkRequestTooLargeError, readBoundedHeroLinkJson } from "@/lib/homepage-hero-link-request";
import { readBoundedHomepageHeroManualForm, HomepageHeroManualUploadTooLargeError } from "@/lib/homepage-hero-manual-upload";
import { homepageHeroManualErrorKey, shouldOfferHomepageHeroManualFallback } from "@/lib/homepage-hero-manual-rules.mjs";

export const maxDuration = 60;

function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  return origin === new URL(request.url).origin;
}

function safeLinkError(error: unknown) {
  if (error instanceof HomepageHeroLinkError) {
    return { error: error.message, status: error.status };
  }
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("private or internal")) {
    return { error: "Private and internal addresses are blocked, including redirect targets.", status: 400 };
  }
  if (message.includes("timed out")) {
    return { error: "The link took too long to respond. Try again.", status: 504 };
  }
  if (message.includes("size limit")) {
    return { error: "The page or picture exceeds the allowed size.", status: 413 };
  }
  if (message.includes("ports 80 and 443")) {
    return { error: "Outside links may use only ports 80 and 443.", status: 400 };
  }
  if (message.includes("redirect")) {
    return { error: "The link redirects too many times or leaves its Aldriva address.", status: 400 };
  }
  return { error: "Could not read that link safely. Check that it is public and uses HTTPS.", status: 502 };
}

export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("homepage_hero_cards")
    .select("*")
    .order("slot", { ascending: true })
    .limit(30);
  if (error) {
    return NextResponse.json(
      { error: "Homepage hero cards are unavailable. Apply the reviewed migration 307 first." },
      { status: 503 },
    );
  }
  return NextResponse.json({ cards: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  let body: Record<string, unknown> | null;
  try {
    body = await readBoundedHeroLinkJson(request) as Record<string, unknown> | null;
  } catch (error) {
    if (error instanceof HeroLinkRequestTooLargeError) {
      return NextResponse.json({ error: error.message }, { status: 413 });
    }
    return NextResponse.json({ error: "Enter a valid JSON request." }, { status: 400 });
  }
  const slot = Number(body?.slot);
  const link = typeof body?.link === "string" ? body.link.trim() : "";
  if (!Number.isInteger(slot) || slot < 1 || slot > 30) {
    return NextResponse.json({ error: "Choose a slot from 1 to 30." }, { status: 400 });
  }
  if (!link || link.length > 2048) {
    return NextResponse.json({ error: "Enter a link up to 2048 characters." }, { status: 400 });
  }

  const limited = await enforcePublicMediaRateLimits(request, user.id);
  if (limited) return limited;

  try {
    const card = await saveHomepageHeroLink(link, slot, user.id);
    invalidateHomepageHeroPublicStatusCache();
    revalidateTag("homepage-hero-cards", { expire: 0 });
    return NextResponse.json({ card }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const result = safeLinkError(error);
    return NextResponse.json({ error: result.error, manualFallbackAvailable: shouldOfferHomepageHeroManualFallback(error) }, { status: result.status });
  }
}

export async function POST(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  let form: FormData;
  try {
    form = await readBoundedHomepageHeroManualForm(request);
  } catch (error) {
    const tooLarge = error instanceof HomepageHeroManualUploadTooLargeError;
    return NextResponse.json({ error: tooLarge ? "Choose an image no larger than 10 MB." : "Enter a valid upload form.", errorKey: tooLarge ? "invalidImage" : "publishFailed" }, { status: tooLarge ? 413 : 400 });
  }

  const slot = Number(form.get("slot"));
  const link = typeof form.get("link") === "string" ? String(form.get("link")) : "";
  const titleEn = typeof form.get("titleEn") === "string" ? String(form.get("titleEn")) : "";
  const titleFr = typeof form.get("titleFr") === "string" ? String(form.get("titleFr")) : "";
  const image = form.get("image");
  if (!Number.isInteger(slot) || slot < 1 || slot > 30) {
    return NextResponse.json({ error: "Choose a slot from 1 to 30." }, { status: 400 });
  }
  if (!image || typeof image === "string") {
    return NextResponse.json({ error: "Choose a picture to upload.", errorKey: "invalidImage" }, { status: 400 });
  }

  const limited = await enforcePublicMediaRateLimits(request, user.id);
  if (limited) return limited;
  try {
    const card = await saveManualHomepageHeroCard(link, slot, user.id, titleEn, titleFr, image);
    invalidateHomepageHeroPublicStatusCache();
    revalidateTag("homepage-hero-cards", { expire: 0 });
    return NextResponse.json({ card }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof HomepageHeroLinkError ? error.message : "Could not publish this manual card. Try again.",
      errorKey: homepageHeroManualErrorKey(error),
    }, { status: error instanceof HomepageHeroLinkError ? error.status : 500 });
  }
}

export async function DELETE(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const slot = Number(new URL(request.url).searchParams.get("slot"));
  if (!Number.isInteger(slot) || slot < 1 || slot > 30) {
    return NextResponse.json({ error: "Choose a slot from 1 to 30." }, { status: 400 });
  }
  const admin = createSupabaseAdmin();
  const { data: deleted, error } = await admin
    .from("homepage_hero_cards")
    .delete()
    .eq("slot", slot)
    .select("poster_url, video_url")
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Could not clear this slot." }, { status: 500 });
  if (deleted) await cleanupHomepageHeroCardAssets(slot, [deleted.poster_url, deleted.video_url]);
  invalidateHomepageHeroPublicStatusCache();
  revalidateTag("homepage-hero-cards", { expire: 0 });
  return NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
}
