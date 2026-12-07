import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { enforceRateLimit } from "@/lib/rate-limit";

const checkoutIdPattern = /^[A-Za-z0-9_-]{1,255}$/;

function statusResponse(
  body: Record<string, string | number | boolean>,
  status = 200
) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

export async function GET(request: NextRequest) {
  const checkoutId = request.nextUrl.searchParams.get("checkout_id");
  if (!checkoutId || !checkoutIdPattern.test(checkoutId)) {
    return statusResponse({ error: "Invalid checkout ID." }, 400);
  }

  const limited = await enforceRateLimit("bachsDonationStatus", request);
  if (limited) return limited;

  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("donations")
    .select("id, fundraiser_id, amount")
    .eq("payment_intent_id", checkoutId)
    .eq("payment_method", "bachs")
    .eq("status", "completed")
    .maybeSingle();

  if (error) {
    console.error("[donate/bachs/status] Donation lookup failed.", {
      errorName: error.name || "UnknownError",
    });
    return statusResponse({ error: "Could not check donation status." }, 500);
  }

  if (!data) return statusResponse({ status: "pending" });

  let isNonprofit = false;
  const { data: fundraiser, error: fundraiserError } = await admin
    .from("fundraisers")
    .select("organizer_id")
    .eq("id", data.fundraiser_id)
    .maybeSingle();

  if (fundraiserError) {
    console.error("[donate/bachs/status] Fundraiser lookup failed.", {
      errorName: fundraiserError.name || "UnknownError",
    });
  } else if (fundraiser?.organizer_id) {
    const { data: organizer, error: organizerError } = await admin
      .from("organizers")
      .select("organization_name, nonprofit_registration_number")
      .eq("id", fundraiser.organizer_id)
      .maybeSingle();

    if (organizerError) {
      console.error("[donate/bachs/status] Organizer lookup failed.", {
        errorName: organizerError.name || "UnknownError",
      });
    } else {
      isNonprofit = Boolean(
        organizer?.organization_name && organizer?.nonprofit_registration_number
      );
    }
  }

  return statusResponse({
    status: "confirmed",
    donationId: data.id,
    amount: String(data.amount),
    isNonprofit,
  });
}
