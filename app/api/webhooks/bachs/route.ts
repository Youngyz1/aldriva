import "server-only";
import { after } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { createBachsClient } from "@/lib/bachs";
import {
  BachsDonationValidationError,
  processBachsDonation,
  validateBachsDonationPayment,
  verifyBachsWebhook,
} from "@/lib/bachs-donation";
import { formatMinorToMajor } from "../../../../lib/currency.mjs";
import {
  claimBachsDonationJobById,
  processClaimedBachsDonationJob,
} from "@/lib/bachs-donation-runner";

// The inline pass can generate a receipt and certificate PDF and send three
// emails, so it needs the same budget as the cron recovery route.
export const maxDuration = 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function ack() {
  return new Response(null, { status: 200 });
}

export async function POST(request: Request) {
  const webhookSecret = process.env.BACHS_WEBHOOK_SECRET;
  const apiKey = process.env.BACHS_API_KEY;
  if (!webhookSecret || !apiKey) {
    return new Response("Bachs webhook is not configured.", { status: 503 });
  }

  const rawBody = await request.text();
  let event;
  try {
    event = verifyBachsWebhook(rawBody, request.headers, webhookSecret);
  } catch {
    return new Response("Invalid webhook signature or payload.", { status: 400 });
  }

  if (event.type !== "collection.succeeded") return ack();

  const eventData = isRecord(event.data) ? event.data : {};
  const eventMetadata = isRecord(eventData.metadata) ? eventData.metadata : {};
  const reference = typeof eventData.reference === "string" ? eventData.reference : "";
  const looksLikeDonation =
    reference.startsWith("aldriva_donation_") || eventMetadata.kind === "donation";
  if (!looksLikeDonation) return ack();

  const checkoutId =
    typeof eventData.checkout_id === "string" ? eventData.checkout_id : "";
  if (!checkoutId) {
    return new Response("Donation checkout reference is missing.", { status: 422 });
  }

  try {
    const checkout = await createBachsClient().checkoutSessions.get(checkoutId);
    const admin = createSupabaseAdmin();
    const checkoutMetadata = isRecord(checkout.metadata) ? checkout.metadata : {};
    const fundraiserId =
      typeof checkoutMetadata.fundraiser_id === "string" ? checkoutMetadata.fundraiser_id : "";
    if (!fundraiserId) {
      throw new BachsDonationValidationError("invalid_fundraiser_metadata");
    }
    const { data: fundraiser, error: fundraiserError } = await admin
      .from("fundraisers")
      .select("currency")
      .eq("id", fundraiserId)
      .maybeSingle();
    if (fundraiserError) throw fundraiserError;
    if (!fundraiser) {
      throw new BachsDonationValidationError("fundraiser_not_found");
    }

    const donation = validateBachsDonationPayment(eventData, checkout, fundraiser.currency);

    const result = await processBachsDonation(donation, event.id, {
      enqueueDonation: async (verifiedDonation, eventId) => {
        const { data, error } = await admin.rpc(
          "enqueue_bachs_donation_processing_job",
          {
            p_event_id: eventId,
            p_checkout_id: verifiedDonation.checkoutId,
            p_reference: verifiedDonation.reference,
            p_fundraiser_id: verifiedDonation.fundraiserId,
            p_fundraiser_slug: verifiedDonation.fundraiserSlug,
            p_donation_amount: formatMinorToMajor(
              verifiedDonation.donationAmountMinor,
              verifiedDonation.currency
            )!,
            p_tip_amount: formatMinorToMajor(verifiedDonation.tipMinor, verifiedDonation.currency)!,
            p_total_amount: formatMinorToMajor(
              verifiedDonation.totalMinor,
              verifiedDonation.currency
            )!,
            p_currency: verifiedDonation.currency,
            p_donor_name: verifiedDonation.donorName,
            p_donor_email: verifiedDonation.donorEmail,
            p_donor_user_id: verifiedDonation.donorUserId,
            p_message: verifiedDonation.message,
          }
        );

        if (error || typeof data !== "string") {
          throw new Error("Could not persist the verified Bachs donation.");
        }
        return data;
      },
      recordDonation: async (_verifiedDonation, jobId) => {
        const { data, error } = await admin
          .rpc("record_bachs_donation_from_processing_job", {
            p_job_id: jobId,
          })
          .returns<Array<{
            donation_id: string | null;
            donor_user_id: string | null;
            is_new: boolean;
            fundraiser_found: boolean;
          }>>();

        if (error || !Array.isArray(data) || !data[0]) {
          throw new Error("Could not record the Bachs donation.");
        }
        return {
          donationId: data[0].donation_id,
          isNew: data[0].is_new,
          fundraiserFound: data[0].fundraiser_found,
        };
      },
    });

    if (!result.fundraiserFound) {
      console.error("[bachs-webhook] Verified payment queued for fundraiser reconciliation.", {
        eventId: event.id,
      });
    }

    // Recorded payments are finished inline so the donor sees the comment,
    // receipt, certificate, and organizer notice without waiting for cron. The
    // cron route remains the safety net: it claims the same job lease, and any
    // failure here is turned into retry state by the shared runner.
    if (result.fundraiserFound && result.donationId) {
      try {
        after(async () => {
          try {
            const jobAdmin = createSupabaseAdmin();
            const job = await claimBachsDonationJobById(jobAdmin, result.jobId);
            if (!job) return;
            await processClaimedBachsDonationJob(jobAdmin, job);
          } catch (error) {
            console.error(
              "[bachs-webhook] Inline donation processing failed; the cron recovery job will retry.",
              {
                jobId: result.jobId,
                errorName: error instanceof Error ? error.name : "UnknownError",
              }
            );
          }
        });
      } catch (error) {
        console.error(
          "[bachs-webhook] Could not schedule inline donation processing; the cron recovery job will retry.",
          {
            jobId: result.jobId,
            errorName: error instanceof Error ? error.name : "UnknownError",
          }
        );
      }
    }

    return ack();
  } catch (error) {
    if (error instanceof BachsDonationValidationError) {
      console.error("[bachs-webhook] Donation event rejected:", {
        eventId: event.id,
        reason: error.code,
      });
      return new Response("Invalid donation payment details.", { status: 422 });
    }

    console.error("[bachs-webhook] Donation processing failed:", {
      eventId: event.id,
      errorName: error instanceof Error ? error.name : "Unknown error",
    });

    return new Response("Donation processing failed. Retry the webhook.", {
      status: 500,
    });
  }
}
