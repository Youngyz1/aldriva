import "server-only";
import Stripe from "stripe";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServer } from "@/lib/supabase-server";
import { enforceRateLimit } from "@/lib/rate-limit";
import { formatMinorToMajor, MIN_DONATION_MINOR, parseMajorToMinor } from "@/lib/currency.mjs";

if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error("STRIPE_SECRET_KEY is not set.");
}

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export async function POST(req: NextRequest) {
  try {
    const {
      amount,
      tip = 0,
      fundraiserSlug,
      fundraiserTitle,
      donorName,
      donorEmail,
      message,
      anonymous = false,
      saveCard = false,
      // UUID generated client-side at the moment the user clicks "Proceed".
      checkoutAttemptId,
    } = await req.json();
    const supabase = await createSupabaseServer();
    const { data: authData } = await supabase.auth.getUser();
    const userId = authData.user?.id ?? "";
    console.log("[donate/intent] auth check:", {
  hasUser: Boolean(authData.user),
  userId: authData.user?.id,
  email: authData.user?.email,
});

    // Before stripe.customers.create / paymentIntents.create below. Signed-in
    // donors are keyed on their user id; anonymous donation is supported, so
    // those fall back to IP.
    const limited = await enforceRateLimit("paymentIntent", req, userId || null);
    if (limited) return limited;

    if (typeof fundraiserSlug !== "string" || !fundraiserSlug) {
      return NextResponse.json(
        { error: "Invalid donation details." },
        { status: 400 }
      );
    }

    // Scoped to status = 'published' and not soft-deleted — the only
    // status value the public "Published fundraisers are public" RLS
    // policy exposes to anyone other than the owner/admin/beneficiary, so
    // this doesn't reveal anything the public fundraiser page doesn't
    // already keep hidden. Same 404 + message for "doesn't exist" and
    // "exists but not published/deleted" — no enumeration signal either
    // way, matching the existing message rather than introducing a new one.
    const { data: fundraiser } = await supabaseAdmin
      .from("fundraisers")
      .select("id, title, slug, currency")
      .eq("slug", fundraiserSlug)
      .eq("status", "published")
      .is("deleted_at", null)
      .single();

    if (!fundraiser) {
      return NextResponse.json(
        { error: "Fundraiser not found." },
        { status: 404 }
      );
    }

    const fundraiserCurrency = String(fundraiser.currency || "USD").toUpperCase();
    if (fundraiserCurrency !== "USD") {
      return NextResponse.json(
        { error: `Stripe donation checkout is only available for USD fundraisers. This fundraiser accepts ${fundraiserCurrency} through its campaign checkout.` },
        { status: 409 }
      );
    }

    // Stripe's legacy donation route is USD-only. Parse decimal strings into
    // integer cents and keep the metadata and amount sent to Stripe exact.
    const donationMinor = parseMajorToMinor(amount, "USD");
    const tipMinor = parseMajorToMinor(tip, "USD");
    if (donationMinor === null || donationMinor < MIN_DONATION_MINOR.USD || tipMinor === null) {
      return NextResponse.json(
        { error: "Donation must be at least $1.00 and use no more than two decimal places." },
        { status: 400 }
      );
    }
    const totalMinor = donationMinor + tipMinor;
    if (totalMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
      return NextResponse.json({ error: "Donation amount is too large." }, { status: 400 });
    }
    const totalCents = Number(totalMinor);
    const donationAmount = formatMinorToMajor(donationMinor, "USD")!;
    const tipAmount = formatMinorToMajor(tipMinor, "USD")!;
    const totalAmount = formatMinorToMajor(totalMinor, "USD")!;

    const normalizedEmail =
      typeof donorEmail === "string" ? donorEmail.trim() : "";
    const normalizedName =
      typeof donorName === "string" ? donorName.trim() : "";

    // Anonymous: hide the name from public donor feeds but keep it in Stripe
    // for internal records / fraud prevention (per spec requirement).
    const publicDonorName = anonymous
      ? "Anonymous"
      : normalizedName || "Anonymous";

    // Optional: create a Stripe Customer so future payments are linked
    let customerId: string | undefined;
    if (saveCard && normalizedEmail) {
      const customer = await stripe.customers.create({
        email: normalizedEmail,
        name: normalizedName || undefined,
        metadata: {
          kind: "donor",
          fundraiser_id: fundraiser.id,
          fundraiser_slug: fundraiser.slug,
        },
      });
      customerId = customer.id;
    }

    // Idempotency key: same fundraiser + donor + amount combination
    const idempotencyKey =
      checkoutAttemptId && typeof checkoutAttemptId === "string"
        ? `donation-intent-${checkoutAttemptId}`
        : `donation-${fundraiser.id}-${normalizedEmail || "guest"}-${totalCents}-${Date.now()}`;

    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: totalCents,
        currency: "usd",
        automatic_payment_methods: { enabled: true },
        customer: customerId,
        setup_future_usage: saveCard ? "off_session" : undefined,
        ...(normalizedEmail ? { receipt_email: normalizedEmail } : {}),
        metadata: {
          // Identifies this intent as a donation for the webhook
          kind: "donation",
          fundraiser_id: fundraiser.id,
          fundraiser_slug: fundraiser.slug,
          fundraiser_title: fundraiser.title || fundraiserTitle || "",
          // Public name (shown on donor feed)
          donor_name: publicDonorName,
          // Full name always stored in Stripe for records (not shown publicly when anonymous)
          donor_name_real: normalizedName || "",
          donor_email: normalizedEmail,
          user_id: userId,
          message: message || "",
          donation_amount: donationAmount,
          tip_amount: tipAmount,
          total_amount: totalAmount,
          currency: "usd",
          anonymous: String(anonymous),
          save_card: String(Boolean(saveCard)),
        },
      },
      { idempotencyKey }
    );

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
    });
  } catch (err: unknown) {
    console.error("[donate/intent]", err);
    return NextResponse.json({ error: "Could not start the payment. Please try again." }, { status: 500 });
  }
}
