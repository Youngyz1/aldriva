import "server-only";

import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { createSupabaseServer } from "@/lib/supabase-server";
import { checkRateLimitFailClosed } from "@/lib/rate-limit";
import {
  cleanupHomepageHeroRequestImage,
  getHomepageHeroRequestImageUrl,
  HomepageHeroLinkError,
  normalizeHomepageHeroCardLink,
  saveHomepageHeroRequestImage,
} from "@/lib/homepage-hero-link-preview";
import { HeroLinkRequestTooLargeError, readBoundedHeroLinkJson } from "@/lib/homepage-hero-link-request";
import {
  canCreateHomepageHeroRequest,
  canSubmitHomepageHeroRequest,
  validateHomepageHeroRequestPayload,
  validateHomepageHeroRequesterMedia,
} from "@/lib/homepage-hero-request-rules.mjs";
import { createNotification } from "@/lib/notifications";
import { MAX_PUBLIC_MEDIA_BYTES, PUBLIC_MEDIA_TYPES } from "@/lib/media/constants";

const REQUEST_BODY_MAX_BYTES = Math.ceil(MAX_PUBLIC_MEDIA_BYTES / 3) * 4 + 16_384;
const MAX_PENDING_HOMEPAGE_HERO_REQUESTS = 5;
type RequesterMediaPayload = Extract<ReturnType<typeof validateHomepageHeroRequesterMedia>, { ok: true }>["value"];

function userRequestRow(row: Record<string, unknown>) {
  const imageKey = typeof row.request_image_key === "string" ? row.request_image_key : "";
  const userId = typeof row.user_id === "string" ? row.user_id : "";
  const imageUrl = imageKey && userId ? getHomepageHeroRequestImageUrl(imageKey, userId) : null;
  const publicRow = { ...row };
  delete publicRow.request_image_key;
  delete publicRow.user_id;
  return { ...publicRow, request_image_url: imageUrl };
}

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
      .select("id, user_id, link_url, status, slot, admin_note, created_at, decided_at, request_title_en, request_title_fr, request_image_key")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) return NextResponse.json({ requests: [] }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ requests: (data ?? []).map((row: Record<string, unknown>) => userRequestRow(row)) }, { headers: { "Cache-Control": "no-store" } });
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
    body = await readBoundedHeroLinkJson(request, REQUEST_BODY_MAX_BYTES);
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

  const input = body as Record<string, unknown>;
  const hasRequesterMedia = ["imageBase64", "imageType", "imageSize", "titleEn", "titleFr"]
    .some((key) => Object.hasOwn(input, key));
  let requesterMedia: RequesterMediaPayload | null = null;
  if (hasRequesterMedia) {
    const checked = validateHomepageHeroRequesterMedia(input, {
      maxBytes: MAX_PUBLIC_MEDIA_BYTES,
      allowedTypes: PUBLIC_MEDIA_TYPES,
    });
    if (!checked.ok) {
      const error = checked.reason === "invalid_title"
        ? "Enter an English title up to 180 characters and an optional French title up to 180 characters."
        : "Choose a JPEG, PNG, WebP or AVIF picture no larger than 10 MB.";
      return NextResponse.json({ error }, { status: 400 });
    }
    requesterMedia = checked.value;
  }

  let storedMedia: { imageKey: string; imageUrl: string } | null = null;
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

    const { count: pendingCount, error: pendingCountError } = await (admin as any)
      .from("homepage_hero_requests")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("status", "pending");
    if (pendingCountError) return NextResponse.json({ error: "Requests are temporarily unavailable. Try again." }, { status: 503 });
    const pendingPermission = canCreateHomepageHeroRequest({
      pendingCount: pendingCount ?? 0,
      limit: MAX_PENDING_HOMEPAGE_HERO_REQUESTS,
    });
    if (!pendingPermission.allowed) {
      return NextResponse.json({ error: "You already have the maximum of five pending requests." }, { status: 429 });
    }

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

    if (requesterMedia) {
      try {
        storedMedia = await saveHomepageHeroRequestImage(
          Buffer.from(requesterMedia.image_base64, "base64"),
          user.id,
          requesterMedia.image_type,
        );
      } catch (error) {
        if (error instanceof HomepageHeroLinkError) {
          return NextResponse.json({ error: error.message }, { status: error.status });
        }
        return NextResponse.json({ error: "The picture could not be saved. Try again." }, { status: 500 });
      }
    }

    const insertClient = requesterMedia ? admin : await createSupabaseServer();
    const { data, error } = await (insertClient as any)
      .from("homepage_hero_requests")
      .insert({
        user_id: user.id,
        link_url: validated.value.link_url,
        ...(requesterMedia && storedMedia ? {
          request_title_en: requesterMedia.title_en,
          request_title_fr: requesterMedia.title_fr || null,
          request_image_key: storedMedia.imageKey,
        } : {}),
      })
      .select("id, user_id, link_url, status, slot, admin_note, created_at, decided_at, request_title_en, request_title_fr, request_image_key")
      .single();
    if (error) {
      if (storedMedia) await cleanupHomepageHeroRequestImage(storedMedia.imageKey, user.id);
      if (error.code === "23505") {
        return NextResponse.json({ error: "You already have a pending request for this link." }, { status: 409 });
      }
      if (error.message?.includes("homepage_hero_request_pending_limit")) {
        return NextResponse.json({ error: "You already have the maximum of five pending requests." }, { status: 429 });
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

    return NextResponse.json({ request: userRequestRow(data as Record<string, unknown>) }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    if (storedMedia) await cleanupHomepageHeroRequestImage(storedMedia.imageKey, user.id);
    return NextResponse.json({ error: "Could not send your request. Try again." }, { status: 500 });
  }
}
