import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import {
  BachsDonationManualReviewError,
  processBachsDonationJob,
  type BachsDonationProcessingJob,
} from "@/lib/bachs-donation";
import { recalculateFundraiserRaised } from "@/lib/donations";
import { processDonationReceipt } from "@/lib/receipt";
import { processDonationCertificate } from "@/lib/certificate";
import { notifyOrganizerOfDonation } from "@/lib/donation-notifications";
import { getSiteUrl } from "@/lib/site-url";

export const maxDuration = 60;

type DonationRecordResult = {
  donation_id: string | null;
  donor_user_id: string | null;
  is_new: boolean;
  fundraiser_found: boolean;
};

function retryDelayMs(attemptCount: number) {
  return Math.min(6 * 60 * 60 * 1000, 30_000 * 2 ** Math.min(Math.max(attemptCount - 1, 0), 10));
}

async function updateClaimedJob(
  admin: ReturnType<typeof createSupabaseAdmin>,
  job: BachsDonationProcessingJob,
  values: Record<string, unknown>
) {
  const { data, error } = await admin
    .from("bachs_donation_processing_jobs")
    .update(values)
    .eq("id", job.id)
    .eq("lock_token", job.lock_token)
    .select("id")
    .maybeSingle();

  if (error || !data) throw new Error("Bachs donation job lease was lost.");
}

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
    try {
      const result = await processBachsDonationJob(job, {
        recordDonation: async (claimedJob) => {
          const { data: resultRows, error: recordError } = await admin
            .rpc("record_bachs_donation_from_processing_job", {
              p_job_id: claimedJob.id,
            })
            .returns<DonationRecordResult[]>();

          if (recordError || !Array.isArray(resultRows) || !resultRows[0]) {
            throw new Error("Bachs donation recording failed.");
          }
          const record = resultRows[0];
          return record.fundraiser_found ? record.donation_id : null;
        },
        recalculateRaised: async (fundraiserId) => {
          await recalculateFundraiserRaised(fundraiserId, { throwOnError: true });
        },
        saveComment: async (claimedJob) => {
          const { error: commentError } = await admin.from("comments").upsert(
            {
              target_type: "fundraiser",
              target_id: claimedJob.fundraiser_id,
              author_name: claimedJob.donor_name,
              author_email: claimedJob.donor_email,
              user_id: claimedJob.donor_user_id,
              body: claimedJob.message,
              status: "approved",
              payment_intent_id: claimedJob.checkout_id,
            },
            { onConflict: "payment_intent_id", ignoreDuplicates: false }
          );
          if (commentError) throw new Error("Bachs donation comment save failed.");
        },
        processReceipt: async (donationId, delivery) => {
          await processDonationReceipt(donationId, {
            throwOnError: true,
            idempotencyKey: delivery.idempotencyKey,
            emailPayload: delivery.payload,
            persistEmailPayload: delivery.savePayload,
          });
        },
        processCertificate: async (donationId, delivery) => {
          await processDonationCertificate(donationId, {
            throwOnError: true,
            idempotencyKey: delivery.idempotencyKey,
            emailPayload: delivery.payload,
            persistEmailPayload: delivery.savePayload,
          });
        },
        notifyOrganizer: async (claimedJob, dedupeKey, delivery) => {
          await notifyOrganizerOfDonation({
            fundraiserId: claimedJob.fundraiser_id,
            donorName: claimedJob.donor_name,
            amount: Number(claimedJob.total_amount),
            currency: claimedJob.currency,
            message: claimedJob.message,
            base: getSiteUrl(),
            emailIdempotencyKey: delivery.idempotencyKey,
            emailPayload: delivery.payload,
            persistEmailPayload: delivery.savePayload,
            dedupeKey,
            throwOnFailure: true,
          });
        },
        saveEmailPayload: async (jobId, lockToken, field, payload) => {
          const { data: updated, error: updateError } = await admin
            .from("bachs_donation_processing_jobs")
            .update({ [field]: payload, updated_at: new Date().toISOString() })
            .eq("id", jobId)
            .eq("lock_token", lockToken)
            .select("id")
            .maybeSingle();
          if (updateError || !updated) {
            throw new Error("Bachs donation job lease was lost.");
          }
        },
        markStep: async (jobId, lockToken, field, at) => {
          const values: Record<string, unknown> = {
            [field]: at,
            updated_at: at,
          };
          const payloadFieldByStep: Partial<
            Record<
              typeof field,
              | "receipt_email_payload"
              | "certificate_email_payload"
              | "organizer_email_payload"
            >
          > = {
            receipt_processed_at: "receipt_email_payload",
            certificate_processed_at: "certificate_email_payload",
            organizer_notified_at: "organizer_email_payload",
          };
          const payloadField = payloadFieldByStep[field];
          if (payloadField) values[payloadField] = null;
          const { data: updated, error: updateError } = await admin
            .from("bachs_donation_processing_jobs")
            .update(values)
            .eq("id", jobId)
            .eq("lock_token", lockToken)
            .select("id")
            .maybeSingle();
          if (updateError || !updated) {
            throw new Error("Bachs donation job lease was lost.");
          }
        },
        markComplete: async (jobId, lockToken, at) => {
          if (job.id !== jobId || job.lock_token !== lockToken) {
            throw new Error("Bachs donation job lease was lost.");
          }
          await updateClaimedJob(admin, job, {
            status: "completed",
            completed_at: at,
            updated_at: at,
            lock_token: null,
            locked_until: null,
            last_error: null,
            donor_name: "Anonymous",
            donor_email: null,
            donor_user_id: null,
            message: null,
            receipt_email_payload: null,
            certificate_email_payload: null,
            organizer_email_payload: null,
          });
        },
      });

      if (result.waitingForFundraiser) {
        console.error("[cron/bachs-donations] Payment is waiting for its fundraiser to be restored.", {
          jobId: job.id,
        });
        const at = new Date();
        await updateClaimedJob(admin, job, {
          status: "pending",
          last_error: "fundraiser_not_found",
          next_attempt_at: new Date(at.getTime() + retryDelayMs(job.attempt_count)).toISOString(),
          lock_token: null,
          locked_until: null,
          updated_at: at.toISOString(),
        });
        waitingForFundraiser += 1;
      } else {
        completed += 1;
      }
    } catch (processingError) {
      const at = new Date();
      const manualReview = processingError instanceof BachsDonationManualReviewError;
      const reason = manualReview
        ? processingError.code
        : processingError instanceof Error
          ? processingError.name
          : "UnknownError";

      console.error("[cron/bachs-donations] Recovery job failed.", {
        jobId: job.id,
        reason,
      });

      try {
        await updateClaimedJob(admin, job, {
          status: manualReview ? "needs_review" : "pending",
          last_error: reason,
          next_attempt_at: new Date(at.getTime() + retryDelayMs(job.attempt_count)).toISOString(),
          lock_token: null,
          locked_until: null,
          updated_at: at.toISOString(),
        });
      } catch (retryStateError) {
        retryStateFailures += 1;
        console.error("[cron/bachs-donations] Could not persist recovery retry state.", {
          jobId: job.id,
          reason:
            retryStateError instanceof Error
              ? retryStateError.name
              : "UnknownError",
        });
        continue;
      }

      if (manualReview) needsReview += 1;
      else retrying += 1;
    }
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
