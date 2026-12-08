import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServer } from "@/lib/supabase-server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getSiteUrl } from "@/lib/site-url";
import { createBachsClient } from "@/lib/bachs";
import {
  buildBachsDonationCheckout,
  maxBachsAmountMinor,
} from "@/lib/bachs-donation";
import {
  formatMinorToMajor,
  MIN_DONATION_MINOR,
  normalizeCurrency,
  parseMajorToMinor,
} from "@/lib/currency.mjs";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidEmail(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isPublicSiteUrl(value: string) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    const privateAddress =
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      /^127\./.test(hostname) ||
      /^10\./.test(hostname) ||
      /^192\.168\./.test(hostname) ||
      /^169\.254\./.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname);
    return ["http:", "https:"].includes(url.protocol) && !privateAddress;
  } catch {
    return false;
  }
}

function fundraiserReturnUrl(
  slug: string,
  status: "pending" | "cancelled",
  siteUrl: string
) {
  const url = new URL(
    `/fundraisers/${encodeURIComponent(slug)}/donate`,
    siteUrl
  );
  url.searchParams.set("bachs", status);
  return url.toString();
}

function isBachsCheckoutUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ["checkout.bachs.io", "sandbox-checkout.bachs.io"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!isRecord(parsed)) {
      return NextResponse.json({ error: "Invalid donation details." }, { status: 400 });
    }
    body = parsed;
  } catch {
    return NextResponse.json({ error: "Invalid donation details." }, { status: 400 });
  }

  const fundraiserSlug =
    typeof body.fundraiserSlug === "string" ? body.fundraiserSlug.trim() : "";
  const checkoutAttemptId =
    typeof body.checkoutAttemptId === "string" ? body.checkoutAttemptId.trim() : "";
  const donorName = typeof body.donorName === "string" ? body.donorName.trim() : "";
  const donorEmail = typeof body.donorEmail === "string" ? body.donorEmail.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const anonymous = typeof body.anonymous === "boolean" ? body.anonymous : false;

  if (
    !fundraiserSlug ||
    fundraiserSlug.length > 255 ||
    !uuidPattern.test(checkoutAttemptId) ||
    (body.anonymous !== undefined && typeof body.anonymous !== "boolean") ||
    donorName.length > 255 ||
    (donorEmail !== "" && !isValidEmail(donorEmail)) ||
    message.length > 1000 ||
    (body.donorName !== undefined && typeof body.donorName !== "string") ||
    (body.donorEmail !== undefined && typeof body.donorEmail !== "string") ||
    (body.message !== undefined && typeof body.message !== "string")
  ) {
    return NextResponse.json({ error: "Invalid donation details." }, { status: 400 });
  }

  const supabase = await createSupabaseServer();
  const { data: authData } = await supabase.auth.getUser();
  const donorUserId = authData.user?.id ?? "";
  const limited = await enforceRateLimit("paymentIntent", request, donorUserId || null);
  if (limited) return limited;

  const admin = createSupabaseAdmin();
  const { data: fundraiser } = await admin
    .from("fundraisers")
    .select("id, title, slug, currency")
    .eq("slug", fundraiserSlug)
    .eq("status", "published")
    .is("deleted_at", null)
    .maybeSingle();

  if (!fundraiser) {
    return NextResponse.json({ error: "Fundraiser not found." }, { status: 404 });
  }

  // Campaign currency is authoritative. A body-supplied currency is ignored.
  const currency = normalizeCurrency(fundraiser.currency);
  if (!currency) {
    return NextResponse.json(
      { error: "This fundraiser has an unsupported currency." },
      { status: 409 }
    );
  }
  const donationMinor = parseMajorToMinor(body.amount, currency);
  const tipMinor = body.tip === undefined ? BigInt(0) : parseMajorToMinor(body.tip, currency);
  const totalMinor = donationMinor === null || tipMinor === null ? null : donationMinor + tipMinor;
  const maxMinor = maxBachsAmountMinor(currency);
  if (
    donationMinor === null ||
    donationMinor < MIN_DONATION_MINOR[currency] ||
    tipMinor === null ||
    tipMinor < BigInt(0) ||
    totalMinor === null ||
    maxMinor === null ||
    totalMinor > maxMinor
  ) {
    return NextResponse.json(
      { error: `Donation amount must be at least ${formatMinorToMajor(MIN_DONATION_MINOR[currency], currency)} ${currency}.` },
      { status: 400 }
    );
  }

  const siteUrl = getSiteUrl();
  if (!isPublicSiteUrl(siteUrl)) {
    return NextResponse.json(
      { error: "Bachs checkout needs a publicly reachable site URL." },
      { status: 503 }
    );
  }

  if (!process.env.BACHS_API_KEY) {
    return NextResponse.json(
      { error: "Bachs checkout is not configured." },
      { status: 503 }
    );
  }

  try {
    const checkout = buildBachsDonationCheckout({
      fundraiserId: fundraiser.id,
      fundraiserSlug: fundraiser.slug,
      fundraiserTitle: fundraiser.title || "",
      donorName,
      donorEmail,
      donorUserId,
      message,
      anonymous,
      donationMinor,
      tipMinor,
      currency,
      checkoutAttemptId,
      successUrl: fundraiserReturnUrl(fundraiser.slug, "pending", siteUrl),
      cancelUrl: fundraiserReturnUrl(fundraiser.slug, "cancelled", siteUrl),
    });

    const session = await createBachsClient().checkoutSessions.create(
      checkout.request,
      { idempotencyKey: checkout.idempotencyKey }
    );

    if (!isBachsCheckoutUrl(session.checkout_url)) {
      return NextResponse.json(
        { error: "Could not start the payment. Please try again." },
        { status: 502 }
      );
    }

    return NextResponse.json({
      checkoutUrl: session.checkout_url,
      checkoutId: session.checkout_id,
    });
  } catch (error) {
    console.error(
      "[donate/bachs] Checkout creation failed:",
      error instanceof Error ? error.name : "Unknown error"
    );
    return NextResponse.json(
      { error: "Could not start the payment. Please try again." },
      { status: 502 }
    );
  }
}
