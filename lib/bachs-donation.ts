import {
  webhooks,
  type PaymentMethodCorridor,
  type CheckoutSessionResponse,
  type CreateCheckoutSessionRequest,
  type WebhookEvent,
} from "@bachs/sdk";
import {
  currencyExponent,
  formatMinorToMajor,
  getBachsPaymentMethodTypes,
  MIN_DONATION_MINOR,
  normalizeCurrency,
  parseMajorToMinor,
} from "./currency.mjs";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const donationReferencePrefix = "aldriva_donation_";
const MAX_BACHS_AMOUNT_MAJOR_WHOLE = BigInt(9_999_999_999);

export function maxBachsAmountMinor(code: unknown) {
  const exponent = currencyExponent(code);
  if (exponent === null) return null;
  const scale = BigInt(10) ** BigInt(exponent);
  return MAX_BACHS_AMOUNT_MAJOR_WHOLE * scale + (scale - BigInt(1));
}

export class BachsDonationValidationError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "BachsDonationValidationError";
  }
}

export class BachsDonationProcessingError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "BachsDonationProcessingError";
  }
}

export type BachsDonationCheckoutInput = {
  fundraiserId: string;
  fundraiserSlug: string;
  fundraiserTitle: string;
  donorName: string;
  donorEmail: string;
  donorUserId: string;
  message: string;
  anonymous: boolean;
  donationMinor: bigint;
  tipMinor: bigint;
  currency: string;
  checkoutAttemptId: string;
  successUrl: string;
  cancelUrl: string;
};

export function buildBachsDonationCheckout(input: BachsDonationCheckoutInput) {
  const currency = normalizeCurrency(input.currency);
  const maxMinor = maxBachsAmountMinor(currency);
  const paymentMethodTypes = getBachsPaymentMethodTypes(currency);
  const totalMinor = input.donationMinor + input.tipMinor;
  if (
    currency === null ||
    maxMinor === null ||
    input.donationMinor < MIN_DONATION_MINOR[currency] ||
    input.tipMinor < BigInt(0) ||
    totalMinor > maxMinor
  ) {
    throw new BachsDonationValidationError("invalid_amount");
  }

  if (!uuidPattern.test(input.checkoutAttemptId)) {
    throw new BachsDonationValidationError("invalid_attempt_id");
  }

  const reference = `${donationReferencePrefix}${input.checkoutAttemptId}`;
  const metadata = {
    kind: "donation",
    fundraiser_id: input.fundraiserId,
    fundraiser_slug: input.fundraiserSlug,
    fundraiser_title: input.fundraiserTitle,
    checkout_attempt_id: input.checkoutAttemptId,
    donor_name: input.anonymous ? "Anonymous" : input.donorName || "Anonymous",
    donor_name_real: input.donorName,
    donor_email: input.donorEmail,
    user_id: input.donorUserId,
    message: input.message,
    donation_amount: formatMinorToMajor(input.donationMinor, currency)!,
    tip_amount: formatMinorToMajor(input.tipMinor, currency)!,
    total_amount: formatMinorToMajor(totalMinor, currency)!,
    currency,
    anonymous: String(input.anonymous),
  };

  const request: CreateCheckoutSessionRequest = {
    pricing: {
      currency,
      amount: formatMinorToMajor(totalMinor, currency)!,
      price_type: "fixed",
    },
    ...(input.donorEmail
      ? {
          customer: {
            email: input.donorEmail,
            name: input.anonymous ? "Anonymous" : input.donorName || "Anonymous",
          },
        }
      : {}),
    billing_currency: currency,
    ...(paymentMethodTypes === null
      ? {}
      : { payment_method_types: paymentMethodTypes as PaymentMethodCorridor[] }),
    reference,
    metadata,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
  };

  return {
    request,
    idempotencyKey: `aldriva-donation-${input.checkoutAttemptId}`,
    reference,
    totalMinor,
  };
}

export function verifyBachsWebhook(
  rawBody: string,
  headers: Headers,
  secret: string
): WebhookEvent {
  return webhooks.constructEvent(rawBody, headers, secret);
}

export type VerifiedBachsDonation = {
  checkoutId: string;
  reference: string;
  fundraiserId: string;
  fundraiserSlug: string;
  donationAmountMinor: bigint;
  tipMinor: bigint;
  totalMinor: bigint;
  currency: string;
  donorName: string;
  donorEmail: string | null;
  donorUserId: string | null;
  message: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requiredString(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function optionalCheckoutEmail(checkout: CheckoutSessionResponse) {
  const customerDetails = asRecord(checkout.customer_details);
  const customer = asRecord(checkout.customer);
  const value =
    requiredString(customerDetails || {}, "email") ||
    requiredString(customer || {}, "email");
  return value?.trim() || null;
}

export function validateBachsDonationPayment(
  eventData: Record<string, unknown>,
  checkout: CheckoutSessionResponse,
  fundraiserCurrency: unknown
): VerifiedBachsDonation {
  const metadata = asRecord(checkout.metadata);
  const eventMetadata = asRecord(eventData.metadata);

  if (!metadata || metadata.kind !== "donation") {
    throw new BachsDonationValidationError("not_donation");
  }
  if (eventData.status !== "SUCCEEDED") {
    throw new BachsDonationValidationError("payment_not_succeeded");
  }
  if (
    typeof checkout.checkout_id !== "string" ||
    typeof eventData.checkout_id !== "string" ||
    checkout.checkout_id !== eventData.checkout_id
  ) {
    throw new BachsDonationValidationError("checkout_mismatch");
  }
  if (
    typeof checkout.status !== "string" ||
    checkout.status.toLowerCase() !== "completed" ||
    typeof checkout.payment_status !== "string" ||
    checkout.payment_status.toLowerCase() !== "succeeded"
  ) {
    throw new BachsDonationValidationError("checkout_not_paid");
  }

  // The checkout API defines recurring as null for one-time sessions and an
  // object for subscription sessions. It is missing from the installed SDK
  // response type, but the SDK preserves unknown API fields at runtime.
  const recurring = asRecord(checkout)?.recurring;
  if (!Object.prototype.hasOwnProperty.call(checkout, "recurring") || recurring !== null) {
    throw new BachsDonationValidationError("checkout_not_one_time");
  }

  if (
    checkout.session_mode !== null &&
    checkout.session_mode !== undefined &&
    checkout.session_mode !== "CART" &&
    checkout.session_mode !== "SELECTION"
  ) {
    throw new BachsDonationValidationError("invalid_session_mode");
  }

  const attemptId = requiredString(metadata, "checkout_attempt_id");
  const reference = requiredString(eventData, "reference");
  if (
    !attemptId ||
    !uuidPattern.test(attemptId) ||
    !reference ||
    reference !== `${donationReferencePrefix}${attemptId}` ||
    checkout.reference !== reference
  ) {
    throw new BachsDonationValidationError("reference_mismatch");
  }

  const fundraiserId = requiredString(metadata, "fundraiser_id");
  const fundraiserSlug = requiredString(metadata, "fundraiser_slug");
  if (
    !fundraiserId ||
    !uuidPattern.test(fundraiserId) ||
    !fundraiserSlug ||
    fundraiserSlug.length > 255
  ) {
    throw new BachsDonationValidationError("invalid_fundraiser_metadata");
  }

  const currency = normalizeCurrency(fundraiserCurrency);
  if (!currency) {
    throw new BachsDonationValidationError("invalid_fundraiser_currency");
  }

  const donationAmountMinor = parseMajorToMinor(metadata.donation_amount, currency);
  const tipMinor = parseMajorToMinor(metadata.tip_amount, currency);
  const metadataTotalMinor = parseMajorToMinor(metadata.total_amount, currency);
  // A USD fundraiser may be paid in a local currency and settled in USD, as
  // before. For non-USD fundraisers, only the exact campaign currency counts.
  const eventChargeCurrency = requiredString(eventData, "currency");
  const eventSettlementCurrency = requiredString(eventData, "settlement_currency");
  const eventSettledInUsd =
    currency === "USD" && eventChargeCurrency !== "USD" && eventSettlementCurrency === "USD";
  const eventAmountMinor = parseMajorToMinor(
    eventSettledInUsd ? eventData.settlement_amount : eventData.amount,
    currency
  );
  const checkoutAmountMinor = parseMajorToMinor(checkout.amount, currency);
  const metadataCurrency = requiredString(metadata, "currency");
  const eventCurrency = eventSettledInUsd ? eventSettlementCurrency : eventChargeCurrency;
  const checkoutCurrency = requiredString(checkout, "currency");
  const minimumMinor = MIN_DONATION_MINOR[currency];

  if (
    donationAmountMinor === null ||
    donationAmountMinor < minimumMinor ||
    tipMinor === null ||
    metadataTotalMinor === null ||
    metadataTotalMinor !== donationAmountMinor + tipMinor ||
    eventAmountMinor !== metadataTotalMinor ||
    checkoutAmountMinor !== metadataTotalMinor ||
    metadataCurrency !== currency ||
    eventCurrency !== currency ||
    checkoutCurrency !== currency
  ) {
    throw new BachsDonationValidationError("amount_or_currency_mismatch");
  }

  if (eventMetadata) {
    for (const key of ["kind", "fundraiser_id", "checkout_attempt_id", "total_amount", "currency"]) {
      if (eventMetadata[key] !== undefined && eventMetadata[key] !== metadata[key]) {
        throw new BachsDonationValidationError("event_metadata_mismatch");
      }
    }
  }

  const publicName = requiredString(metadata, "donor_name");
  const rawEmail = requiredString(metadata, "donor_email")?.trim() || optionalCheckoutEmail(checkout);
  const rawUserId = requiredString(metadata, "user_id")?.trim() || "";
  const message = requiredString(metadata, "message")?.trim() || "";
  const anonymous = requiredString(metadata, "anonymous");

  if (
    !publicName ||
    publicName.length > 255 ||
    (rawEmail !== null && rawEmail.length > 254) ||
    (rawEmail !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) ||
    (rawUserId !== "" && !uuidPattern.test(rawUserId)) ||
    message.length > 1000 ||
    (anonymous !== "true" && anonymous !== "false")
  ) {
    throw new BachsDonationValidationError("invalid_donor_metadata");
  }

  return {
    checkoutId: checkout.checkout_id,
    reference,
    fundraiserId,
    fundraiserSlug,
    donationAmountMinor,
    tipMinor,
    totalMinor: metadataTotalMinor,
    currency,
    donorName: publicName,
    donorEmail: rawEmail,
    donorUserId: rawUserId || null,
    message: message || null,
  };
}

export type BachsDonationRecord = {
  donationId: string;
  isNew: boolean;
  donorUserId: string | null;
};

export async function processBachsDonation(
  donation: VerifiedBachsDonation,
  eventId: string,
  dependencies: {
    enqueueDonation: (
      donation: VerifiedBachsDonation,
      eventId: string
    ) => Promise<string>;
    recordDonation: (
      donation: VerifiedBachsDonation,
      jobId: string
    ) => Promise<{ donationId: string | null; isNew: boolean; fundraiserFound: boolean }>;
  }
) {
  if (!eventId || eventId.length > 255) {
    throw new BachsDonationProcessingError("invalid_event_id");
  }
  const jobId = await dependencies.enqueueDonation(donation, eventId);
  if (!jobId) throw new BachsDonationProcessingError("recovery_job_missing");

  const record = await dependencies.recordDonation(donation, jobId);
  if (!record.fundraiserFound) {
    return { jobId, donationId: null, isNew: false, fundraiserFound: false };
  }
  if (!record.donationId) {
    throw new BachsDonationProcessingError("donation_record_missing");
  }

  return {
    jobId,
    donationId: record.donationId,
    isNew: record.isNew,
    fundraiserFound: true,
  };
}

export type BachsDonationJobStep =
  | "raised_recalculated_at"
  | "comment_saved_at"
  | "receipt_processed_at"
  | "certificate_processed_at"
  | "organizer_notified_at";

export type BachsDonationEmailStartField =
  | "receipt_email_started_at"
  | "certificate_email_started_at"
  | "organizer_email_started_at";

export type BachsDonationEmailPayload = {
  from: string;
  to: string | string[];
  subject: string;
  html: string;
  attachments?: Array<{ filename: string; content: string }>;
};

export type BachsDonationEmailDelivery = {
  idempotencyKey: string;
  payload: BachsDonationEmailPayload | null;
  savePayload: (payload: BachsDonationEmailPayload) => Promise<void>;
};

export type BachsDonationProcessingJob = {
  id: string;
  checkout_id: string;
  donation_id: string | null;
  fundraiser_id: string;
  donor_name: string;
  donor_email: string | null;
  donor_user_id: string | null;
  message: string | null;
  total_amount: number | string;
  currency: string;
  status: "pending" | "completed" | "needs_review";
  attempt_count: number;
  lock_token: string;
  raised_recalculated_at: string | null;
  comment_saved_at: string | null;
  receipt_processed_at: string | null;
  certificate_processed_at: string | null;
  organizer_notified_at: string | null;
  receipt_email_started_at: string | null;
  certificate_email_started_at: string | null;
  organizer_email_started_at: string | null;
  receipt_email_payload: BachsDonationEmailPayload | null;
  certificate_email_payload: BachsDonationEmailPayload | null;
  organizer_email_payload: BachsDonationEmailPayload | null;
};

export class BachsDonationManualReviewError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "BachsDonationManualReviewError";
  }
}

export const BACHS_EMAIL_IDEMPOTENCY_REVIEW_AFTER_MS = 23 * 60 * 60 * 1000;

export async function processBachsDonationJob(
  job: BachsDonationProcessingJob,
  dependencies: {
    recordDonation: (
      job: BachsDonationProcessingJob
    ) => Promise<string | null>;
    recalculateRaised: (fundraiserId: string) => Promise<void>;
    saveComment: (job: BachsDonationProcessingJob) => Promise<void>;
    processReceipt: (
      donationId: string,
      delivery: BachsDonationEmailDelivery
    ) => Promise<void>;
    processCertificate: (
      donationId: string,
      delivery: BachsDonationEmailDelivery
    ) => Promise<void>;
    notifyOrganizer: (
      job: BachsDonationProcessingJob,
      dedupeKey: string,
      delivery: BachsDonationEmailDelivery
    ) => Promise<void>;
    saveEmailPayload: (
      jobId: string,
      lockToken: string,
      field:
        | "receipt_email_payload"
        | "certificate_email_payload"
        | "organizer_email_payload",
      payload: BachsDonationEmailPayload
    ) => Promise<void>;
    markStep: (
      jobId: string,
      lockToken: string,
      field: BachsDonationJobStep | BachsDonationEmailStartField,
      at: string
    ) => Promise<void>;
    markComplete: (jobId: string, lockToken: string, at: string) => Promise<void>;
    now?: () => Date;
  }
) {
  const now = dependencies.now || (() => new Date());

  if (!job.donation_id) {
    const donationId = await dependencies.recordDonation(job);
    if (!donationId) return { completed: false, waitingForFundraiser: true };
    job.donation_id = donationId;
  }

  const markDone = async (field: BachsDonationJobStep, action: () => Promise<void>) => {
    if (job[field]) return;
    await action();
    const at = now().toISOString();
    await dependencies.markStep(job.id, job.lock_token, field, at);
    job[field] = at;
  };

  const prepareEmailRetry = async (field: BachsDonationEmailStartField) => {
    const startedAt = job[field];
    if (startedAt) {
      const age = now().getTime() - Date.parse(startedAt);
      if (!Number.isFinite(age) || age >= BACHS_EMAIL_IDEMPOTENCY_REVIEW_AFTER_MS) {
        throw new BachsDonationManualReviewError("email_idempotency_window_elapsed");
      }
      return;
    }
    const at = now().toISOString();
    await dependencies.markStep(job.id, job.lock_token, field, at);
    job[field] = at;
  };

  const emailDelivery = (
    field:
      | "receipt_email_payload"
      | "certificate_email_payload"
      | "organizer_email_payload",
    idempotencyKey: string
  ): BachsDonationEmailDelivery => ({
    idempotencyKey,
    payload: job[field],
    savePayload: async (payload) => {
      await dependencies.saveEmailPayload(job.id, job.lock_token, field, payload);
      job[field] = payload;
    },
  });

  await markDone("raised_recalculated_at", () =>
    dependencies.recalculateRaised(job.fundraiser_id)
  );
  await markDone("comment_saved_at", () =>
    job.message && job.message.trim().length >= 2
      ? dependencies.saveComment(job)
      : Promise.resolve()
  );
  await markDone("receipt_processed_at", async () => {
    await prepareEmailRetry("receipt_email_started_at");
    await dependencies.processReceipt(
      job.donation_id!,
      emailDelivery(
        "receipt_email_payload",
        `bachs-donation-receipt/${job.donation_id}`
      )
    );
  });
  job.receipt_email_payload = null;
  await markDone("certificate_processed_at", async () => {
    await prepareEmailRetry("certificate_email_started_at");
    await dependencies.processCertificate(
      job.donation_id!,
      emailDelivery(
        "certificate_email_payload",
        `bachs-donation-certificate/${job.donation_id}`
      )
    );
  });
  job.certificate_email_payload = null;
  await markDone("organizer_notified_at", async () => {
    await prepareEmailRetry("organizer_email_started_at");
    await dependencies.notifyOrganizer(
      job,
      `bachs-donation/${job.donation_id}/organizer`,
      emailDelivery(
        "organizer_email_payload",
        `bachs-donation-organizer/${job.donation_id}`
      )
    );
  });
  job.organizer_email_payload = null;

  await dependencies.markComplete(job.id, job.lock_token, now().toISOString());
  return { completed: true, waitingForFundraiser: false };
}
