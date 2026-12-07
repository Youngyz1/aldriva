import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import type { BachsDonationProcessingJob } from "@/lib/bachs-donation";
import { processClaimedBachsDonationJob } from "@/lib/bachs-donation-runner";

export const maxDuration = 60;

async function handleCron(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .rpc("claim_bachs_donation_processing_jobs", { p_limit: 2 })
    .returns<BachsDonationProcessingJob[]>();

  if (error || !Array.isArray(data)) {
    console.error("[cron/bachs-donations] Could not claim recovery jobs.", {
      errorName: error?.name || "UnknownError",
    });
    return NextResponse.json({ error: "Could not claim recovery jobs." }, { status: 500 });
  }

  let completed = 0;
  let waitingForFundraiser = 0;
  let needsReview = 0;
  let retrying = 0;
  let retryStateFailures = 0;

  for (const job of data) {
    const outcome = await processClaimedBachsDonationJob(admin, job);

    if (outcome === "completed") completed += 1;
    else if (outcome === "waitingForFundraiser") waitingForFundraiser += 1;
    else if (outcome === "needsReview") needsReview += 1;
    else if (outcome === "retrying") retrying += 1;
    else retryStateFailures += 1;
  }

  return NextResponse.json(
    {
      claimed: data.length,
      completed,
      waitingForFundraiser,
      retrying,
      needsReview,
      retryStateFailures,
    },
    { status: retryStateFailures > 0 ? 500 : 200 }
  );
}

export async function GET(request: NextRequest) {
  return handleCron(request);
}

export async function POST(request: NextRequest) {
  return handleCron(request);
}
