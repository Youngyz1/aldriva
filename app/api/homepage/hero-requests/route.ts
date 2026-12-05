import "server-only";

import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { createSupabaseServer } from "@/lib/supabase-server";
import { checkRateLimitFailClosed } from "@/lib/rate-limit";
import { normalizeHomepageHeroCardLink } from "@/lib/homepage-hero-link-preview";
import { HeroLinkRequestTooLargeError, readBoundedHeroLinkJson } from "@/lib/homepage-hero-link-request";
import { canSubmitHomepageHeroRequest, validateHomepageHeroRequestPayload } from "@/lib/homepage-hero-request-rules.mjs";
import { createNotification } from "@/lib/notifications";

function sameOrigin(request: NextRequest) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

function validationMessage(reason: string) {
  if (reason === "invalid_link") return "Enter an Aldriva path or an HTTPS link.";
  return "Enter a valid request.";
}

export async function GET() {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "Sign in to view your requests." }, { status: 401 });

  try {
    const supabase = await createSupabaseServer();
    const { data, error } = await (supabase as any)
      .from("homepage_hero_requests")
      .select("id, link_url, status, slot, admin_note, created_at, decided_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) return NextResponse.json({ requests: [] }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ requests: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ requests: [] }, { headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: NextRequest) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "Sign in to send a request." }, { status: 401 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });

  let body: unknown;
  try {
    body = await readBoundedHeroLinkJson(request);
  } catch (error) {
    if (error instanceof HeroLinkRequestTooLargeError) {
      return NextResponse.json({ error: "The request is too large." }, { status: 413 });
    }
    return NextResponse.json({ error: "Enter a valid request." }, { status: 400 });
  }

  const validated = validateHomepageHeroRequestPayload(body, (link) => normalizeHomepageHeroCardLink(link).storedLink);
  if (!validated.ok) {
    return NextResponse.json({ error: validationMessage(validated.reason) }, { status: 400 });
  }

  try {
    const admin = createSupabaseAdmin();
    const { data: pending, error: pendingError } = await (admin as any)
      .from("homepage_hero_requests")
      .select("id")
      .eq("user_id", user.id)
      .eq("link_url", validated.value.link_url)
      .eq("status", "pending")
      .maybeSingle();
    if (pendingError) return NextResponse.json({ error: "Requests are temporarily unavailable. Try again." }, { status: 503 });

    const userKey = createHash("sha256").update(user.id).digest("hex");
    const rateLimit = await checkRateLimitFailClosed("homepageHeroRequest", `user:${userKey}`);
    const permission = canSubmitHomepageHeroRequest({ hasPending: Boolean(pending), rateLimit });
    if (!permission.allowed) {
      if (permission.reason === "pending") {
        return NextResponse.json({ error: "You already have a pending request for this link." }, { status: 409 });
      }
      if (permission.reason === "rate_limited") {
        return NextResponse.json({ error: "You have reached the request limit. Try again tomorrow." }, { status: 429 });
      }
      return NextResponse.json({ error: "Requests are temporarily unavailable. Try again." }, { status: 503 });
    }

    const supabase = await createSupabaseServer();
    const { data, error } = await (supabase as any)
      .from("homepage_hero_requests")
      .insert({
        user_id: user.id,
        link_url: validated.value.link_url,
      })
      .select("id, link_url, status, slot, admin_note, created_at, decided_at")
      .single();
    if (error) {
      if (error.code === "23505") {
        return NextResponse.json({ error: "You already have a pending request for this link." }, { status: 409 });
      }
      if (error.message?.includes("homepage_hero_request_daily_limit")) {
        return NextResponse.json({ error: "You have reached the request limit. Try again tomorrow." }, { status: 429 });
      }
      return NextResponse.json({ error: "Could not send your request. Try again." }, { status: 400 });
    }

    try {
      const { data: admins } = await admin
        .from("profiles")
        .select("id")
        .eq("role", "admin")
        .eq("status", "active")
        .is("deleted_at", null);
      const recipients = (admins ?? []).map((profile) => profile.id).filter((id) => id !== user.id);
      await Promise.allSettled(recipients.map((userId) => createNotification({
        userId,
        type: "homepage_hero_request",
        title: "New homepage promotion request",
        body: "A new request is waiting for review.",
        link: "/admin/homepage?tab=requests",
      })));
    } catch {
      // Request persistence is primary; the Requests-tab count remains the alert fallback.
    }

    return NextResponse.json({ request: data }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not send your request. Try again." }, { status: 500 });
  }
}
