import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { getCurrentUser, isAdmin } from "@/lib/auth";
import {
  cleanupHomepageHeroCardAssets,
  cleanupHomepageHeroRequestImage,
  getHomepageHeroRequestImageUrl,
  HomepageHeroLinkError,
  saveHomepageHeroLink,
  saveHomepageHeroRequestCard,
} from "@/lib/homepage-hero-link-preview";
import { invalidateHomepageHeroPublicStatusCache } from "@/lib/homepage-hero-cards";
import { decideHomepageHeroRequest } from "@/lib/homepage-hero-request-rules.mjs";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { HeroLinkRequestTooLargeError, readBoundedHeroLinkJson } from "@/lib/homepage-hero-link-request";
import { shouldOfferHomepageHeroManualFallback } from "@/lib/homepage-hero-manual-rules.mjs";
import { createNotification } from "@/lib/notifications";
import { resolveAiLocale } from "@/lib/ai/locale";

export const maxDuration = 60;

const slots = Array.from({ length: 30 }, (_, index) => index + 1);

function sameOrigin(request: NextRequest) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

function unavailable() {
  return NextResponse.json({ error: "Promotion requests are unavailable. Apply the reviewed migration 311 first." }, { status: 503 });
}

function safeLinkError(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (error instanceof HomepageHeroLinkError) {
    if (error.status === 429) return { message: "The public media limit has been reached. Try again later.", status: 429 };
    if (error.status === 504 || message.includes("timed out")) return { message: "The link took too long to respond. Try again.", status: 504 };
    if (error.status === 413 || message.includes("size limit")) return { message: "The page or picture exceeds the allowed size.", status: 413 };
    if (message.includes("private or internal")) return { message: "Private and internal addresses cannot be promoted.", status: 400 };
    if (message.includes("ports 80 and 443")) return { message: "Outside links may use only ports 80 and 443.", status: 400 };
    if (message.includes("redirect")) return { message: "The link redirects too many times or leaves its Aldriva address.", status: 400 };
    if (message.includes("could not be read publicly") || message.includes("http 403") || message.includes("http 401")) {
      return { message: "This site blocked access to its link preview. Try a public page with a share picture.", status: 400 };
    }
    if (message.includes("sign-in")) return { message: "This Aldriva page requires sign-in and cannot be promoted.", status: 400 };
    if (message.includes("not public")) return { message: "This Aldriva page is not public and cannot be promoted.", status: 400 };
    if (message.includes("no share picture") || message.includes("share image")) return { message: "This page needs a supported share picture before it can be promoted.", status: 400 };
    return { message: "We could not read the page or its share picture. The site may block previews; use a public link with a share picture.", status: error.status };
  }
  if (message.includes("private or internal")) return { message: "Private and internal addresses cannot be promoted.", status: 400 };
  if (message.includes("timed out")) return { message: "The link took too long to respond. Try again.", status: 504 };
  if (message.includes("size limit")) return { message: "The page or picture exceeds the allowed size.", status: 413 };
  if (message.includes("ports 80 and 443")) return { message: "Outside links may use only ports 80 and 443.", status: 400 };
  if (message.includes("redirect")) return { message: "The link redirects too many times or leaves its Aldriva address.", status: 400 };
  return { message: "We could not read the page or its share picture. The site may block previews; use a public link with a share picture.", status: 502 };
}

async function notifyRequester(userId: string, status: "published" | "declined", adminNote: string | null) {
  try {
    const locale = await resolveAiLocale(userId);
    const published = status === "published";
    await createNotification({
      userId,
      type: "homepage_hero_request",
      title: locale === "fr"
        ? published ? "Votre demande est publiée" : "Votre demande a été refusée"
        : published ? "Your promotion request is published" : "Your promotion request was declined",
      body: locale === "fr"
        ? published ? "Votre page apparaît maintenant dans le carrousel de la page d’accueil." : adminNote || "L’équipe a examiné votre demande."
        : published ? "Your page now appears in the homepage carousel." : adminNote || "The team has reviewed your request.",
      link: "/advertise",
    });
  } catch {
    // Notifications are best-effort; the request decision remains authoritative.
  }
}

export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  try {
    const admin = createSupabaseAdmin();
    const [{ data: rows, error }, { data: occupiedRows, error: cardsError }, { count }] = await Promise.all([
      (admin as any)
        .from("homepage_hero_requests")
        .select("id, user_id, link_url, status, slot, admin_note, created_at, decided_at, decided_by, request_title_en, request_title_fr, request_image_key")
        .order("created_at", { ascending: false })
        .limit(100),
      admin.from("homepage_hero_cards").select("slot").limit(30),
      (admin as any)
        .from("homepage_hero_requests")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
    ]);
    if (error) return unavailable();

    const requestRows = (rows ?? []) as Array<Record<string, any>>;
    const userIds = [...new Set(requestRows.map((row) => row.user_id).filter((id): id is string => typeof id === "string"))];
    const names = new Map<string, string>();
    if (userIds.length) {
      const { data: profiles } = await admin.from("profiles").select("id, display_name").in("id", userIds);
      for (const profile of profiles ?? []) {
        if (profile.display_name) names.set(profile.id, profile.display_name);
      }
    }

    const occupied = new Set((occupiedRows ?? []).map((row) => Number(row.slot)));
    const requests = requestRows.map((row) => ({
      ...row,
      request_image_url: typeof row.request_image_key === "string"
        ? getHomepageHeroRequestImageUrl(row.request_image_key, row.user_id)
        : null,
      user_name: names.get(row.user_id) ?? `User ${String(row.user_id).slice(0, 8)}`,
    }));
    return NextResponse.json({
      requests,
      openSlots: cardsError ? [] : slots.filter((slot) => !occupied.has(slot)),
      slotsUnavailable: Boolean(cardsError),
      pendingCount: count ?? requestRows.filter((row) => row.status === "pending").length,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return unavailable();
  }
}

export async function POST(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const adminUser = await getCurrentUser().catch(() => null);
  if (!adminUser) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  let body: Record<string, unknown> | null;
  try {
    const value = await readBoundedHeroLinkJson(request);
    body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch (error) {
    const status = error instanceof HeroLinkRequestTooLargeError ? 413 : 400;
    return NextResponse.json({ error: status === 413 ? "The request is too large." : "Enter a valid request." }, { status });
  }

  const id = typeof body?.id === "string" ? body.id : "";
  const action = typeof body?.action === "string" ? body.action : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "Choose a valid request." }, { status: 400 });
  }
  if (action !== "approve" && action !== "accept" && action !== "decline") {
    return NextResponse.json({ error: "Choose accept or decline." }, { status: 400 });
  }

  const admin = createSupabaseAdmin();
  const { data: row, error: requestError } = await (admin as any)
    .from("homepage_hero_requests")
    .select("id, user_id, link_url, status, request_title_en, request_title_fr, request_image_key")
    .eq("id", id)
    .maybeSingle();
  if (requestError) return unavailable();
  if (!row) return NextResponse.json({ error: "Request not found." }, { status: 404 });
  if (row.status !== "pending") return NextResponse.json({ error: "This request has already been decided." }, { status: 409 });

  if (action === "decline") {
    const declineReason = typeof body?.admin_note === "string" ? body.admin_note.trim() : "";
    if (body?.admin_note != null && typeof body.admin_note !== "string") {
      return NextResponse.json({ error: "Enter a valid decline reason." }, { status: 400 });
    }
    if (declineReason.length > 500) return NextResponse.json({ error: "Keep the decline reason to 500 characters or fewer." }, { status: 400 });
    const decision = decideHomepageHeroRequest({ requestStatus: row.status, action, slot: null, openSlots: [] });
    if (!decision.ok) return NextResponse.json({ error: "This request has already been decided." }, { status: 409 });
    const { data, error } = await (admin as any)
      .from("homepage_hero_requests")
      .update({ status: decision.status, slot: null, admin_note: declineReason || null, request_image_key: null, decided_at: new Date().toISOString(), decided_by: adminUser.id })
      .eq("id", id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (error) return NextResponse.json({ error: "Could not decline this request. Try again." }, { status: 500 });
    if (!data) return NextResponse.json({ error: "This request has already been decided." }, { status: 409 });
    if (row.request_image_key) await cleanupHomepageHeroRequestImage(row.request_image_key, row.user_id);
    await notifyRequester(row.user_id, "declined", declineReason || null);
    return NextResponse.json({ success: true, status: "declined" }, { headers: { "Cache-Control": "no-store" } });
  }

  const slot = typeof body?.slot === "number" ? body.slot : Number(body?.slot);
  const { data: cardRows, error: cardsError } = await admin.from("homepage_hero_cards").select("slot").limit(30);
  if (cardsError) return NextResponse.json({ error: "Could not check homepage slots. The request remains pending." }, { status: 503 });
  const occupied = new Set((cardRows ?? []).map((card) => Number(card.slot)));
  const openSlots = slots.filter((item) => !occupied.has(item));
  const decision = decideHomepageHeroRequest({ requestStatus: row.status, action, slot, openSlots });
  if (!decision.ok && decision.reason === "no_open_slots") {
    return NextResponse.json({ error: "No open homepage slots are available. This request remains pending." }, { status: 409 });
  }
  if (!decision.ok) return NextResponse.json({ error: "That slot is no longer open. The request remains pending; refresh and choose an open slot." }, { status: 409 });

  const requesterPicture = typeof row.request_image_key === "string" && typeof row.request_title_en === "string";
  try {
    // Recheck immediately before the existing save flow so a stale admin panel cannot replace a card.
    const { data: currentCard, error: currentCardError } = await admin
      .from("homepage_hero_cards")
      .select("slot")
      .eq("slot", decision.slot!)
      .maybeSingle();
    if (currentCardError) return NextResponse.json({ error: "Could not verify that slot. The request remains pending." }, { status: 503 });
    if (currentCard) return NextResponse.json({ error: "That slot is no longer open. The request remains pending; refresh and choose an open slot." }, { status: 409 });

    const savedCard = requesterPicture
      ? await saveHomepageHeroRequestCard(row.link_url, decision.slot!, row.user_id, row.request_image_key, row.request_title_en, row.request_title_fr ?? "")
      : await saveHomepageHeroLink(row.link_url, decision.slot!, adminUser.id);
    const { data: updated, error: updateError } = await (admin as any)
      .from("homepage_hero_requests")
      .update({ status: "published", slot: decision.slot, admin_note: null, decided_at: new Date().toISOString(), decided_by: adminUser.id })
      .eq("id", id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (updateError || !updated) {
      const { data: removed } = await admin
        .from("homepage_hero_cards")
        .delete()
        .eq("slot", decision.slot!)
        .eq("link_url", savedCard.link_url)
        .select("poster_url, video_url")
        .maybeSingle();
      if (removed && !requesterPicture) await cleanupHomepageHeroCardAssets(decision.slot!, [removed.poster_url, removed.video_url]);
      invalidateHomepageHeroPublicStatusCache();
      revalidateTag("homepage-hero-cards", { expire: 0 });
      return NextResponse.json({ error: "The request could not be published. It remains pending. Refresh and try again." }, { status: 409 });
    }

    invalidateHomepageHeroPublicStatusCache();
    revalidateTag("homepage-hero-cards", { expire: 0 });
    await notifyRequester(row.user_id, "published", null);
    return NextResponse.json({ success: true, status: "published", slot: decision.slot }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const result = safeLinkError(error);
    return NextResponse.json({
      error: `${result.message} Your request remains pending.`,
      manualFallbackAvailable: !requesterPicture && shouldOfferHomepageHeroManualFallback(error),
    }, { status: result.status });
  }
}

export async function DELETE(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "Choose a valid request." }, { status: 400 });
  }
  const admin = createSupabaseAdmin();
  const { data: deleted, error } = await (admin as any)
    .from("homepage_hero_requests")
    .delete()
    .eq("id", id)
    .select("id, user_id, request_image_key")
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Could not delete this request." }, { status: 500 });
  if (!deleted) return NextResponse.json({ error: "Request not found." }, { status: 404 });
  if (deleted.request_image_key) await cleanupHomepageHeroRequestImage(deleted.request_image_key, deleted.user_id);
  return NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
}
