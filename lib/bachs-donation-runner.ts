import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import {
  BachsDonationManualReviewError,
  processBachsDonationJob,
  type BachsDonationEmailDelivery,
  type BachsDonationEmailPayload,
  type BachsDonationEmailStartField,
  type BachsDonationJobStep,
  type BachsDonationProcessingJob,
} from "@/lib/bachs-donation";
import { recalculateFundraiserRaised } from "@/lib/donations";
import { processDonationReceipt } from "@/lib/receipt";
import { processDonationCertificate } from "@/lib/certificate";
import { notifyOrganizerOfDonation } from "@/lib/donation-notifications";
import { getSiteUrl } from "@/lib/site-url";

// The single place that executes a claimed Bachs donation job and that turns a
// failed run into durable retry state. The cron route and the webhook's inline
// after() path both use it, so a job that fails either way is left in exactly
// the same row state.
export type BachsAdmin = ReturnType<typeof createSupabaseAdmin>;

type DonationRecordResult = {
  donation_id: string | null;
  donor_user_id: string | null;
  is_new: boolean;
  fundraiser_found: boolean;
};

export type BachsDonationJobOutcome =
  | "completed"
  | "waitingForFundraiser"
  | "retrying"
  | "needsReview"
  | "retryStateFailure";

export function bachsRetryDelayMs(attemptCount: number) {
  return Math.min(6 * 60 * 60 * 1000, 30_000 * 2 ** Math.min(Math.max(attemptCount - 1, 0), 10));
}

async function updateClaimedJob(
  admin: BachsAdmin,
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

function buildJobDependencies(admin: BachsAdmin, job: BachsDonationProcessingJob) {
  return {
    recordDonation: async (claimedJob: BachsDonationProcessingJob) => {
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
    recalculateRaised: async (fundraiserId: string) => {
      await recalculateFundraiserRaised(fundraiserId, { throwOnError: true });
    },
    saveComment: async (claimedJob: BachsDonationProcessingJob) => {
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
    processReceipt: async (
      donationId: string,
      delivery: BachsDonationEmailDelivery
    ) => {
      await processDonationReceipt(donationId, {
        throwOnError: true,
        idempotencyKey: delivery.idempotencyKey,
        emailPayload: delivery.payload,
        persistEmailPayload: delivery.savePayload,
      });
    },
    processCertificate: async (
      donationId: string,
      delivery: BachsDonationEmailDelivery
    ) => {
      await processDonationCertificate(donationId, {
        throwOnError: true,
        idempotencyKey: delivery.idempotencyKey,
        emailPayload: delivery.payload,
        persistEmailPayload: delivery.savePayload,
      });
    },
    notifyOrganizer: async (
      claimedJob: BachsDonationProcessingJob,
      dedupeKey: string,
      delivery: BachsDonationEmailDelivery
    ) => {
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
    saveEmailPayload: async (
      jobId: string,
      lockToken: string,
      field:
        | "receipt_email_payload"
        | "certificate_email_payload"
        | "organizer_email_payload",
      payload: BachsDonationEmailPayload
    ) => {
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
    markStep: async (
      jobId: string,
      lockToken: string,
      field: BachsDonationJobStep | BachsDonationEmailStartField,
      at: string
    ) => {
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
    markComplete: async (jobId: string, lockToken: string, at: string) => {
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
  };
}

export async function claimBachsDonationJobById(
  admin: BachsAdmin,
  jobId: string
): Promise<BachsDonationProcessingJob | null> {
  const { data, error } = await admin
    .rpc("claim_bachs_donation_processing_job", { p_job_id: jobId })
    .returns<BachsDonationProcessingJob[]>();

  if (error) throw new Error("Could not claim the Bachs donation job.");
  return Array.isArray(data) && data[0] ? data[0] : null;
}

// Runs one claimed job. Throws when a stage fails; the claim's lease token is
// what keeps a competing worker out.
export async function runBachsDonationJob(
  admin: BachsAdmin,
  claimedJob: BachsDonationProcessingJob
) {
  return processBachsDonationJob(
    claimedJob,
    buildJobDependencies(admin, claimedJob)
  );
}

// Runs a claimed job and records the same durable outcome a cron run would:
// successful runs complete, a missing fundraiser stays pending, and failures
// release the lease, set the retry delay, and store only the error name (or the
// manual-review code). No donor data is ever logged.
export async function processClaimedBachsDonationJob(
  admin: BachsAdmin,
  job: BachsDonationProcessingJob
): Promise<BachsDonationJobOutcome> {
  try {
    const result = await runBachsDonationJob(admin, job);

    if (result.waitingForFundraiser) {
      console.error(
        "[bachs-donation-runner] Payment is waiting for its fundraiser to be restored.",
        { jobId: job.id }
      );
      const at = new Date();
      await updateClaimedJob(admin, job, {
        status: "pending",
        last_error: "fundraiser_not_found",
        next_attempt_at: new Date(
          at.getTime() + bachsRetryDelayMs(job.attempt_count)
        ).toISOString(),
        lock_token: null,
        locked_until: null,
        updated_at: at.toISOString(),
      });
      return "waitingForFundraiser";
    }

    return "completed";
  } catch (processingError) {
    const at = new Date();
    const manualReview = processingError instanceof BachsDonationManualReviewError;
    const reason = manualReview
      ? processingError.code
      : processingError instanceof Error
        ? processingError.name
        : "UnknownError";

    console.error("[bachs-donation-runner] Processing job failed.", {
      jobId: job.id,
      reason,
    });

    try {
      await updateClaimedJob(admin, job, {
        status: manualReview ? "needs_review" : "pending",
        last_error: reason,
        next_attempt_at: new Date(
          at.getTime() + bachsRetryDelayMs(job.attempt_count)
        ).toISOString(),
        lock_token: null,
        locked_until: null,
        updated_at: at.toISOString(),
      });
    } catch (retryStateError) {
      console.error(
        "[bachs-donation-runner] Could not persist processing retry state.",
        {
          jobId: job.id,
          reason:
            retryStateError instanceof Error
              ? retryStateError.name
              : "UnknownError",
        }
      );
      return "retryStateFailure";
    }

    return manualReview ? "needsReview" : "retrying";
  }
}
