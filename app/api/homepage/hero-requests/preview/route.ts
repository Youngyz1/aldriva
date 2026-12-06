import "server-only";

import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { checkRateLimitFailClosed } from "@/lib/rate-limit";
import { HomepageHeroLinkError, normalizeHomepageHeroCardLink, previewHomepageHeroLink } from "@/lib/homepage-hero-link-preview";
import { HeroLinkRequestTooLargeError, readBoundedHeroLinkJson } from "@/lib/homepage-hero-link-request";
import { validateHomepageHeroRequestPayload } from "@/lib/homepage-hero-request-rules.mjs";

function sameOrigin(request: NextRequest) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

function readableFailure(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("login or bot check") || message.includes("sign-in")) {
    return "This page is blocked by a login or bot check. You can add your own picture and title.";
  }
  if (message.includes("timed out") || message.includes("timeout")) {
    return "The page took too long to respond. You can add your own picture and title.";
  }
  if (message.includes("no share picture")) {
    return "No share picture was found. You can add your own picture and title.";
  }
  return "We could not read this page's preview. You can add your own picture and title.";
}

function mayOfferPictureFallback(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if ([
    "private or internal", "credentials", "ports 80 and 443", "redirect", "sign-in", "not public",
    "no longer public", "invalid url", "invalid link", "not an aldriva page",
  ].some((reason) => message.includes(reason))) return false;
  return true;
}

export async function POST(request: NextRequest) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "Sign in to check this link." }, { status: 401 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });

  const userKey = createHash("sha256").update(user.id).digest("hex");
  const limit = await checkRateLimitFailClosed("homepageHeroLinkPreview", `user:${userKey}`);
  if (limit.unavailable) return NextResponse.json({ error: "Link checks are temporarily unavailable. Try again." }, { status: 503 });
  if (!limit.allowed) return NextResponse.json({ error: "You have checked several links. Try again later." }, { status: 429 });

  let body: unknown;
  try {
    body = await readBoundedHeroLinkJson(request);
  } catch (error) {
    const tooLarge = error instanceof HeroLinkRequestTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The request is too large." : "Enter a valid link." }, { status: tooLarge ? 413 : 400 });
  }
  const validated = validateHomepageHeroRequestPayload(body, (value) => normalizeHomepageHeroCardLink(value).storedLink);
  if (!validated.ok) return NextResponse.json({ error: "Enter an Aldriva path or a public HTTPS link." }, { status: 400 });

  try {
    const preview = await previewHomepageHeroLink(validated.value.link_url);
    return NextResponse.json({ preview }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof HomepageHeroLinkError && error.status === 429) {
      return NextResponse.json({ error: "The public media limit has been reached. Try again later." }, { status: 429 });
    }
    const fallbackAvailable = mayOfferPictureFallback(error);
    return NextResponse.json({ error: readableFailure(error), fallbackAvailable }, {
      status: fallbackAvailable ? 422 : error instanceof HomepageHeroLinkError ? error.status : 400,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
