import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { HomepageHeroLinkError, previewHomepageHeroLink } from "@/lib/homepage-hero-link-preview";
import { HeroLinkRequestTooLargeError, readBoundedHeroLinkJson } from "@/lib/homepage-hero-link-request";
import { shouldOfferHomepageHeroManualFallback } from "@/lib/homepage-hero-manual-rules.mjs";

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  }
  let body: Record<string, unknown> | null;
  try {
    body = await readBoundedHeroLinkJson(request) as Record<string, unknown> | null;
  } catch (error) {
    if (error instanceof HeroLinkRequestTooLargeError) {
      return NextResponse.json({ error: error.message }, { status: 413 });
    }
    return NextResponse.json({ error: "Enter a valid JSON request." }, { status: 400 });
  }
  const link = typeof body?.link === "string" ? body.link.trim() : "";
  if (!link || link.length > 2048) {
    return NextResponse.json({ error: "Enter a link up to 2048 characters." }, { status: 400 });
  }

  try {
    const preview = await previewHomepageHeroLink(link);
    return NextResponse.json(preview, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const manualFallbackAvailable = shouldOfferHomepageHeroManualFallback(error);
    if (error instanceof HomepageHeroLinkError) {
      return NextResponse.json({ error: error.message, manualFallbackAvailable }, { status: error.status });
    }
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("private or internal")) {
      return NextResponse.json(
        { error: "Private and internal addresses are blocked, including redirect targets.", manualFallbackAvailable },
        { status: 400 },
      );
    }
    if (message.includes("timed out")) {
      return NextResponse.json({ error: "The link took too long to respond. Try again.", manualFallbackAvailable }, { status: 504 });
    }
    if (message.includes("size limit")) {
      return NextResponse.json({ error: "The page or picture exceeds the allowed size.", manualFallbackAvailable }, { status: 413 });
    }
    if (message.includes("redirect")) {
      return NextResponse.json({ error: "The link redirects too many times or leaves its Aldriva address.", manualFallbackAvailable }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Could not read that link safely. Check that it is public and uses HTTPS.", manualFallbackAvailable },
      { status: 502 },
    );
  }
}
