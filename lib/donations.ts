import "server-only";
import Stripe from "stripe";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { formatMinorToMajor, normalizeCurrency, parseMajorToMinor } from "@/lib/currency.mjs";

const supabaseAdmin = createSupabaseAdmin();

type DonationRecordResult = {
  inserted: boolean;
  fundraiserId: string | null;
  reason: string;
};

type DonationTotalRow = {
  amount: number | string | null;
  currency: string | null;
  status: string | null;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function metadataUserId(value: unknown) {
  return typeof value === "string" && uuidPattern.test(value) ? value : null;
}

async function donationExists(paymentIntentId: string) {
  const { data, error } = await supabaseAdmin
    .from("donations")
    .select("id")
    .eq("payment_intent_id", paymentIntentId)
    .maybeSingle();

  if (error && error.code === "42703") return false;
  if (error) throw error;
  return Boolean(data);
}

export async function recalculateFundraiserRaised(
  fundraiserId: string,
  options: { throwOnError?: boolean } = {}
) {
  const { data: fundraiser, error: fundraiserError } = await supabaseAdmin
    .from("fundraisers")
    .select("currency")
    .eq("id", fundraiserId)
    .maybeSingle();
  if (fundraiserError || !fundraiser) {
    const error = fundraiserError ?? new Error("Fundraiser for raised total was not found.");
    console.error("Donation total fundraiser lookup error:", error);
    if (options.throwOnError) throw new Error("Fundraiser for raised total was not found.");
    return;
  }
  const currency = normalizeCurrency(fundraiser.currency || "USD");
  if (!currency) {
    if (options.throwOnError) throw new Error("Fundraiser currency is invalid.");
    return;
  }
  const data: DonationTotalRow[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await supabaseAdmin
      .from("donations")
      .select("amount, currency, status")
      .eq("fundraiser_id", fundraiserId)
      .order("id", { ascending: true })
      .range(offset, offset + 999);
    if (page.error) {
      console.error("Donation total recalculation error:", page.error.message);
      if (options.throwOnError) throw new Error("Donation total recalculation failed.");
      return;
    }
    data.push(...((page.data ?? []) as DonationTotalRow[]));
    if (!page.data || page.data.length < 1000) break;
  }

  const totalMinor = (data || []).reduce((sum, donation) => {
    const status = donation.status;
    const donationCurrency = (donation.currency || "USD").toUpperCase();
    const amountMinor = parseMajorToMinor(donation.amount ?? "0", currency);
    return (status === "completed" || status === "succeeded") &&
      donationCurrency === currency && amountMinor !== null
      ? sum + amountMinor
      : sum;
  }, BigInt(0));
  const total = formatMinorToMajor(totalMinor, currency);
  if (total === null) {
    if (options.throwOnError) throw new Error("Fundraiser raised total could not be formatted.");
    return;
  }

  const { data: updatedFundraiser, error: updateError } = await supabaseAdmin
    .from("fundraisers")
    .update({ raised: total, raised_amount: total })
    .eq("id", fundraiserId)
    .select("id")
    .maybeSingle();

  if (updateError) {
    console.error("Fundraiser raised update error:", updateError.message);
    if (options.throwOnError) throw new Error("Fundraiser raised total update failed.");
  }

  if (options.throwOnError && !updateError && !updatedFundraiser) {
    throw new Error("Fundraiser for raised total was not found.");
  }
}

export async function recordDonationFromSession(
  session: Stripe.Checkout.Session
): Promise<DonationRecordResult> {
  const meta = session.metadata || {};
  const fundraiserId = meta.fundraiser_id || null;
  const paymentIntentId =
    typeof session.payment_intent === "string" ? session.payment_intent : session.id;

  if (meta.kind !== "donation" || !fundraiserId) {
    return { inserted: false, fundraiserId, reason: "not_donation" };
  }

  if (await donationExists(paymentIntentId)) {
    await recalculateFundraiserRaised(fundraiserId);
    return { inserted: false, fundraiserId, reason: "exists" };
  }

  const { data: fundraiser, error: fundraiserError } = await supabaseAdmin
    .from("fundraisers")
    .select("currency")
    .eq("id", fundraiserId)
    .maybeSingle();
  if (fundraiserError || !fundraiser || (fundraiser.currency || "USD").toUpperCase() !== "USD") {
    return { inserted: false, fundraiserId, reason: "non_usd_fundraiser" };
  }
  const currency = (session.currency || "usd").toUpperCase();
  if (currency !== "USD" || session.amount_total === null) {
    return { inserted: false, fundraiserId, reason: "currency_or_amount_mismatch" };
  }
  const amountMinor = parseMajorToMinor(meta.amount || "0", "USD");
  if (amountMinor === null || amountMinor !== BigInt(session.amount_total)) {
    return { inserted: false, fundraiserId, reason: "currency_or_amount_mismatch" };
  }
  const amount = formatMinorToMajor(BigInt(session.amount_total), "USD");
  if (amount === null) return { inserted: false, fundraiserId, reason: "invalid_amount" };
  const resolvedUserId = metadataUserId(meta.user_id);

  // Invoke record_donation_and_credit RPC atomically (inserts donation AND credits recipient ledger)
  const { data: rpcData, error: rpcError } = await supabaseAdmin
    .rpc("record_donation_and_credit", {
      p_fundraiser_id: fundraiserId,
      p_donor_name: meta.donor_name || "Anonymous",
      p_donor_email: meta.donor_email || session.customer_email || null,
      p_user_id: resolvedUserId,
      p_message: meta.message || null,
      p_amount: amount,
      p_currency: currency,
      p_payment_intent_id: paymentIntentId,
    });

  if (!rpcError && rpcData && rpcData.length > 0) {
    const resultRow = rpcData[0];
    if (resultRow.is_new) {
      if (meta.message && meta.message.trim()) {
        await supabaseAdmin.from("comments").insert({
          target_type: "fundraiser",
          target_id: fundraiserId,
          author_name: meta.donor_name || "Anonymous",
          author_email: meta.donor_email || session.customer_email || null,
          user_id: resolvedUserId,
          body: meta.message.trim(),
          status: "approved",
          payment_intent_id: paymentIntentId,
        });
      }
      await recalculateFundraiserRaised(fundraiserId);
      return { inserted: true, fundraiserId, reason: "inserted" };
    } else {
      await recalculateFundraiserRaised(fundraiserId);
      return { inserted: false, fundraiserId, reason: "exists" };
    }
  }

  const errorMessage = rpcError?.message ?? "record_donation_and_credit RPC returned no data";
  console.error("Donation record_donation_and_credit RPC error:", errorMessage);
  return { inserted: false, fundraiserId, reason: errorMessage };
}

export async function recordDonationFromStripeSessionId(sessionId: string) {
  if (!process.env.STRIPE_SECRET_KEY) {
    return { inserted: false, fundraiserId: null, reason: "stripe_not_configured" };
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  return recordDonationFromSession(session);
}
