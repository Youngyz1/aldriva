import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { getCurrentUser, isAdmin } from "@/lib/auth";
import { cleanupHomepageHeroCardAssets, HomepageHeroLinkError, saveManualHomepageHeroCard } from "@/lib/homepage-hero-link-preview";
import { invalidateHomepageHeroPublicStatusCache } from "@/lib/homepage-hero-cards";
import { decideHomepageHeroManualRequest } from "@/lib/homepage-hero-request-rules.mjs";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { enforcePublicMediaRateLimits } from "@/lib/media/upload-limits";
import { HomepageHeroManualUploadTooLargeError, readBoundedHomepageHeroManualForm } from "@/lib/homepage-hero-manual-upload";
import { homepageHeroManualErrorKey } from "@/lib/homepage-hero-manual-rules.mjs";
import { createNotification } from "@/lib/notifications";
import { resolveAiLocale } from "@/lib/ai/locale";

export const maxDuration = 60;

const slots = Array.from({ length: 30 }, (_, index) => index + 1);

function sameOrigin(request: NextRequest) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

export async function POST(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const adminUser = await getCurrentUser().catch(() => null);
  if (!adminUser) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  let form: FormData;
  try {
    form = await readBoundedHomepageHeroManualForm(request);
  } catch (error) {
    const tooLarge = error instanceof HomepageHeroManualUploadTooLargeError;
    return NextResponse.json({ error: tooLarge ? "Choose an image no larger than 10 MB." : "Enter a valid upload form.", errorKey: tooLarge ? "invalidImage" : "publishFailed" }, { status: tooLarge ? 413 : 400 });
  }

  const id = typeof form.get("id") === "string" ? String(form.get("id")) : "";
  const slot = Number(form.get("slot"));
  const titleEn = typeof form.get("titleEn") === "string" ? String(form.get("titleEn")) : "";
  const titleFr = typeof form.get("titleFr") === "string" ? String(form.get("titleFr")) : "";
  const image = form.get("image");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "Choose a valid promotion request." }, { status: 400 });
  }
  if (!Number.isInteger(slot) || slot < 1 || slot > 30) {
    return NextResponse.json({ error: "Choose a slot from 1 to 30." }, { status: 400 });
  }
  if (!image || typeof image === "string") {
    return NextResponse.json({ error: "Choose a picture to upload.", errorKey: "invalidImage" }, { status: 400 });
  }

  const limited = await enforcePublicMediaRateLimits(request, adminUser.id);
  if (limited) return limited;

  const admin = createSupabaseAdmin();
  const { data: row, error: requestError } = await (admin as any)
    .from("homepage_hero_requests")
    .select("id, user_id, link_url, status")
    .eq("id", id)
    .maybeSingle();
  if (requestError) return NextResponse.json({ error: "Promotion requests are unavailable. Try again." }, { status: 503 });
  if (!row) return NextResponse.json({ error: "Promotion request not found." }, { status: 404 });

  const { data: cardRows, error: cardsError } = await admin.from("homepage_hero_cards").select("slot").limit(30);
  if (cardsError) return NextResponse.json({ error: "Could not check open slots. The request remains pending." }, { status: 503 });
  const occupied = new Set((cardRows ?? []).map((card) => Number(card.slot)));
  const openSlots = slots.filter((candidate) => !occupied.has(candidate));
  const decision = decideHomepageHeroManualRequest({
    requestStatus: row.status,
    slot,
    openSlots,
    hasPicture: true,
    titleEn,
  });
  if (!decision.ok) {
    const messages = {
      already_decided: "This request has already been decided.",
      no_open_slots: "No open homepage slots are available. The request remains pending.",
      slot_unavailable: "That slot is no longer open. The request remains pending; refresh and choose an open slot.",
      missing_picture: "Choose a picture to upload.",
      title_required: "Enter an English title before publishing.",
    } as const;
    return NextResponse.json({ error: messages[decision.reason] }, { status: decision.reason === "already_decided" ? 409 : 400 });
  }

  const { data: currentCard, error: currentCardError } = await admin
    .from("homepage_hero_cards")
    .select("slot")
    .eq("slot", slot)
    .maybeSingle();
  if (currentCardError) return NextResponse.json({ error: "Could not verify that slot. The request remains pending." }, { status: 503 });
  if (currentCard) return NextResponse.json({ error: "That slot is no longer open. The request remains pending; refresh and choose an open slot." }, { status: 409 });

  try {
    const savedCard = await saveManualHomepageHeroCard(row.link_url, slot, adminUser.id, titleEn, titleFr, image);
    const savedCardId = typeof savedCard.id === "string" ? savedCard.id : "";
    const { data: updated, error: updateError } = await (admin as any)
      .from("homepage_hero_requests")
      .update({ status: "published", slot, admin_note: null, decided_at: new Date().toISOString(), decided_by: adminUser.id })
      .eq("id", id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (updateError || !updated) {
      const { data: removed } = await admin
        .from("homepage_hero_cards")
        .delete()
        .eq("id", savedCardId)
        .select("poster_url, video_url")
        .maybeSingle();
      if (removed) await cleanupHomepageHeroCardAssets(slot, [removed.poster_url, removed.video_url]);
      invalidateHomepageHeroPublicStatusCache();
      revalidateTag("homepage-hero-cards", { expire: 0 });
      return NextResponse.json({ error: "The request could not be published. It remains pending. Refresh and try again." }, { status: 409 });
    }

    invalidateHomepageHeroPublicStatusCache();
    revalidateTag("homepage-hero-cards", { expire: 0 });
    try {
      const locale = await resolveAiLocale(row.user_id);
      await createNotification({
        userId: row.user_id,
        type: "homepage_hero_request",
        title: locale === "fr" ? "Votre demande est publiée" : "Your promotion request is published",
        body: locale === "fr" ? "Votre page apparaît maintenant dans le carrousel de la page d’accueil." : "Your page now appears in the homepage carousel.",
        link: "/advertise",
      });
    } catch {
      // The published request remains authoritative if notification delivery fails.
    }
    return NextResponse.json({ success: true, status: "published", slot }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const known = error instanceof HomepageHeroLinkError;
    return NextResponse.json({
      error: `${known ? error.message : "Could not publish this manual card. Try again."} The request remains pending.`,
      errorKey: homepageHeroManualErrorKey(error),
    }, { status: known ? error.status : 500 });
  }
}
