'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = function compileTypeScript(module, filename) {
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const {
  BachsDonationValidationError,
  BachsDonationManualReviewError,
  buildBachsDonationCheckout,
  processBachsDonationJob,
  processBachsDonation,
  maxBachsAmountMinor,
  validateBachsDonationPayment: validateBachsDonationPaymentRaw,
  verifyBachsWebhook,
} = require('../bachs-donation.ts');
const { BachsWebhookError } = require('@bachs/sdk');

const fundraiserId = '11111111-1111-4111-8111-111111111111';
const checkoutAttemptId = '22222222-2222-4222-8222-222222222222';
const reference = `aldriva_donation_${checkoutAttemptId}`;

function validateBachsDonationPayment(eventData, checkout, currency = 'USD') {
  return validateBachsDonationPaymentRaw(eventData, checkout, currency);
}

function buildCheckout() {
  return {
    checkout_id: 'chk_test_donation',
    status: 'completed',
    amount: '57.50',
    currency: 'USD',
    payment_status: 'succeeded',
    recurring: null,
    session_mode: 'CART',
    reference,
    metadata: {
      kind: 'donation',
      fundraiser_id: fundraiserId,
      fundraiser_slug: 'community-library',
      checkout_attempt_id: checkoutAttemptId,
      donor_name: 'Ada Supporter',
      donor_name_real: 'Ada Supporter',
      donor_email: 'ada@example.com',
      user_id: '',
      message: 'For the new books',
      donation_amount: '50.00',
      tip_amount: '7.50',
      total_amount: '57.50',
      currency: 'USD',
      anonymous: 'false',
    },
    customer_details: { email: 'ada@example.com', name: 'Ada Supporter' },
    customer: null,
  };
}

function buildEventData(overrides = {}) {
  return {
    charge_id: 'ch_test_donation',
    checkout_id: 'chk_test_donation',
    reference,
    status: 'SUCCEEDED',
    amount: '57.50',
    currency: 'USD',
    metadata: {
      kind: 'donation',
      fundraiser_id: fundraiserId,
      checkout_attempt_id: checkoutAttemptId,
      total_amount: '57.50',
      currency: 'USD',
    },
    ...overrides,
  };
}

function buildDonation() {
  return validateBachsDonationPayment(buildEventData(), buildCheckout());
}

function createDependencies({ isNew = true, fundraiserFound = true } = {}) {
  const calls = { enqueue: 0, record: 0 };
  return {
    calls,
    dependencies: {
      enqueueDonation: async () => {
        calls.enqueue += 1;
        return 'job-1';
      },
      recordDonation: async () => {
        calls.record += 1;
        return {
          donationId: fundraiserFound ? 'donation-1' : null,
          isNew,
          fundraiserFound,
        };
      },
    },
  };
}

function buildJob(overrides = {}) {
  return {
    id: 'job-1',
    checkout_id: 'chk_test_donation',
    donation_id: 'donation-1',
    fundraiser_id: fundraiserId,
    donor_name: 'Ada Supporter',
    donor_email: 'ada@example.com',
    donor_user_id: null,
    message: 'For the new books',
    total_amount: 57.5,
    currency: 'USD',
    status: 'pending',
    attempt_count: 1,
    lock_token: 'lease-1',
    raised_recalculated_at: null,
    comment_saved_at: null,
    receipt_processed_at: null,
    certificate_processed_at: null,
    organizer_notified_at: null,
    receipt_email_started_at: null,
    certificate_email_started_at: null,
    organizer_email_started_at: null,
    receipt_email_payload: null,
    certificate_email_payload: null,
    organizer_email_payload: null,
    ...overrides,
  };
}

function createJobDependencies(overrides = {}) {
  const calls = {
    record: 0,
    recalculate: 0,
    comment: 0,
    receipt: [],
    certificate: [],
    notification: [],
    payloads: [],
    steps: [],
    complete: 0,
  };
  return {
    calls,
    dependencies: {
      recordDonation: async () => { calls.record += 1; return 'donation-1'; },
      recalculateRaised: async () => { calls.recalculate += 1; },
      saveComment: async () => { calls.comment += 1; },
      processReceipt: async (donationId, delivery) => {
        calls.receipt.push([donationId, delivery.idempotencyKey, delivery.payload]);
      },
      processCertificate: async (donationId, delivery) => {
        calls.certificate.push([donationId, delivery.idempotencyKey, delivery.payload]);
      },
      notifyOrganizer: async (job, dedupeKey, delivery) => {
        calls.notification.push([job, delivery.idempotencyKey, dedupeKey, delivery.payload]);
      },
      saveEmailPayload: async (_jobId, _lockToken, field, payload) => {
        calls.payloads.push([field, payload]);
      },
      markStep: async (_jobId, _lease, field, at) => { calls.steps.push([field, at]); },
      markComplete: async () => { calls.complete += 1; },
      ...overrides,
    },
  };
}

describe('Bachs fundraising donation integration', () => {
  test('caps campaign amounts at the recovery table numeric(12, 2) limit', () => {
    assert.equal(maxBachsAmountMinor('USD'), 999999999999n);

    assert.throws(
      () => buildBachsDonationCheckout({
        fundraiserId,
        fundraiserSlug: 'community-library',
        fundraiserTitle: 'Community Library',
        donorName: 'Ada Supporter',
        donorEmail: 'ada@example.com',
        donorUserId: '',
        message: '',
        anonymous: false,
        donationMinor: 999999999999n,
        tipMinor: 1n,
        currency: 'USD',
        checkoutAttemptId,
        successUrl: 'https://aldriva.example/return',
        cancelUrl: 'https://aldriva.example/cancel',
      }),
      (error) => error instanceof BachsDonationValidationError && error.code === 'invalid_amount'
    );
  });

  test('builds a one-time pricing checkout for donation plus tip', () => {
    const checkout = buildBachsDonationCheckout({
      fundraiserId,
      fundraiserSlug: 'community-library',
      fundraiserTitle: 'Community Library',
      donorName: 'Ada Supporter',
      donorEmail: 'ada@example.com',
      donorUserId: '',
      message: 'For the new books',
      anonymous: false,
      donationMinor: 5000n,
      tipMinor: 750n,
      currency: 'USD',
      checkoutAttemptId,
      successUrl: 'https://aldriva.example/fundraisers/community-library/donate?bachs=pending',
      cancelUrl: 'https://aldriva.example/fundraisers/community-library/donate?bachs=cancelled',
    });

    assert.equal(checkout.request.pricing.amount, '57.50');
    assert.equal(checkout.request.pricing.currency, 'USD');
    assert.equal(checkout.request.billing_currency, 'USD');
    assert.equal(checkout.request.product_cart, undefined);
    assert.equal(checkout.request.reference, reference);
    assert.equal(checkout.request.metadata.total_amount, '57.50');
    assert.equal(checkout.idempotencyKey, `aldriva-donation-${checkoutAttemptId}`);
  });

  test('rejects webhook deliveries with an invalid signature', () => {
    const rawBody = JSON.stringify({ id: 'evt_test', type: 'collection.succeeded' });
    const headers = new Headers();
    assert.throws(
      () => verifyBachsWebhook(rawBody, headers, 'whsec_dGVzdC1zZWNyZXQ='),
      BachsWebhookError
    );
  });

  test('accepts a documented successful one-time checkout with matching amount and currency', () => {
    const donation = buildDonation();
    assert.equal(donation.checkoutId, 'chk_test_donation');
    assert.equal(donation.fundraiserId, fundraiserId);
    assert.equal(donation.donationAmountMinor, 5000n);
    assert.equal(donation.tipMinor, 750n);
    assert.equal(donation.totalMinor, 5750n);
    assert.equal(donation.currency, 'USD');
  });

  test('accepts documented SELECTION mode when recurring is explicitly null', () => {
    const checkout = buildCheckout();
    checkout.session_mode = 'SELECTION';
    assert.equal(validateBachsDonationPayment(buildEventData(), checkout).checkoutId, 'chk_test_donation');
  });

  test('rejects unsuccessful and pending checkout payment statuses', () => {
    for (const payment_status of ['failed', 'pending', 'processing', 'requires_action']) {
      assert.throws(
        () => validateBachsDonationPayment(buildEventData(), { ...buildCheckout(), payment_status }),
        (error) => error instanceof BachsDonationValidationError && error.code === 'checkout_not_paid'
      );
    }
  });

  test('rejects an unsuccessful collection event even if checkout data looks paid', () => {
    assert.throws(
      () => validateBachsDonationPayment(buildEventData({ status: 'FAILED' }), buildCheckout()),
      (error) => error instanceof BachsDonationValidationError && error.code === 'payment_not_succeeded'
    );
  });

  test('rejects recurring and undocumented checkout session shapes', () => {
    assert.throws(
      () => validateBachsDonationPayment(buildEventData(), {
        ...buildCheckout(), recurring: { interval: 'month', interval_count: 1 },
      }),
      (error) => error instanceof BachsDonationValidationError && error.code === 'checkout_not_one_time'
    );
    const missingRecurring = buildCheckout();
    delete missingRecurring.recurring;
    assert.throws(
      () => validateBachsDonationPayment(buildEventData(), missingRecurring),
      (error) => error instanceof BachsDonationValidationError && error.code === 'checkout_not_one_time'
    );
    assert.throws(
      () => validateBachsDonationPayment(buildEventData(), { ...buildCheckout(), session_mode: 'payment' }),
      (error) => error instanceof BachsDonationValidationError && error.code === 'invalid_session_mode'
    );
  });

  test('rejects an incorrect checkout ID', () => {
    assert.throws(
      () => validateBachsDonationPayment(
        buildEventData({ checkout_id: 'chk_other' }),
        buildCheckout()
      ),
      (error) => error instanceof BachsDonationValidationError && error.code === 'checkout_mismatch'
    );
  });

  test('rejects an incorrect reference from either verified source', () => {
    assert.throws(
      () => validateBachsDonationPayment(buildEventData({ reference: 'wrong-ref' }), buildCheckout()),
      (error) => error instanceof BachsDonationValidationError && error.code === 'reference_mismatch'
    );
    assert.throws(
      () => validateBachsDonationPayment(buildEventData(), { ...buildCheckout(), reference: 'wrong-ref' }),
      (error) => error instanceof BachsDonationValidationError && error.code === 'reference_mismatch'
    );
  });

  test('rejects exact amount and currency mismatches independently', () => {
    assert.throws(
      () => validateBachsDonationPayment(buildEventData({ amount: '57.49' }), buildCheckout()),
      (error) => error instanceof BachsDonationValidationError && error.code === 'amount_or_currency_mismatch'
    );
    assert.throws(
      () => validateBachsDonationPayment(buildEventData(), { ...buildCheckout(), amount: '57.49' }),
      (error) => error instanceof BachsDonationValidationError && error.code === 'amount_or_currency_mismatch'
    );
    assert.throws(
      () => validateBachsDonationPayment(buildEventData({ currency: 'NGN' }), buildCheckout()),
      (error) => error instanceof BachsDonationValidationError && error.code === 'amount_or_currency_mismatch'
    );
    assert.throws(
      () => validateBachsDonationPayment(buildEventData(), { ...buildCheckout(), currency: 'NGN' }),
      (error) => error instanceof BachsDonationValidationError && error.code === 'amount_or_currency_mismatch'
    );
  });

  test('accepts a local-currency bank-transfer event settled in USD when settlement amount matches', () => {
    const donation = validateBachsDonationPayment(
      buildEventData({
        amount: '86419.89',
        currency: 'NGN',
        settlement_amount: '57.50',
        settlement_currency: 'USD',
      }),
      buildCheckout()
    );

    assert.equal(donation.checkoutId, 'chk_test_donation');
    assert.equal(donation.totalMinor, 5750n);
    assert.equal(donation.currency, 'USD');
  });

  test('rejects a settled local-currency event when the USD settlement amount mismatches', () => {
    assert.throws(
      () => validateBachsDonationPayment(
        buildEventData({
          amount: '86419.89',
          currency: 'NGN',
          settlement_amount: '40.00',
          settlement_currency: 'USD',
        }),
        buildCheckout()
      ),
      (error) => error instanceof BachsDonationValidationError && error.code === 'amount_or_currency_mismatch'
    );
  });

  test('rejects a local-currency event when settlement currency is not USD or is missing', () => {
    assert.throws(
      () => validateBachsDonationPayment(
        buildEventData({
          amount: '86419.89',
          currency: 'NGN',
          settlement_amount: '57.50',
          settlement_currency: 'EUR',
        }),
        buildCheckout()
      ),
      (error) => error instanceof BachsDonationValidationError && error.code === 'amount_or_currency_mismatch'
    );
    assert.throws(
      () => validateBachsDonationPayment(
        buildEventData({
          amount: '86419.89',
          currency: 'NGN',
          settlement_amount: '57.50',
        }),
        buildCheckout()
      ),
      (error) => error instanceof BachsDonationValidationError && error.code === 'amount_or_currency_mismatch'
    );
  });

  test('existing USD card event still passes', () => {
    const donation = validateBachsDonationPayment(
      buildEventData({ amount: '57.50', currency: 'USD' }),
      buildCheckout()
    );
    assert.equal(donation.totalMinor, 5750n);
    assert.equal(donation.currency, 'USD');
  });

  test('enqueues the verified payment before attempting idempotent donation recording', async () => {
    const { calls, dependencies } = createDependencies({ isNew: true });
    const result = await processBachsDonation(buildDonation(), 'evt_test_donation', dependencies);

    assert.deepEqual(result, {
      jobId: 'job-1', donationId: 'donation-1', isNew: true, fundraiserFound: true,
    });
    assert.deepEqual(calls, { enqueue: 1, record: 1 });
  });

  test('duplicate webhook deliveries reuse the same checkout job and donation record', async () => {
    const { calls, dependencies } = createDependencies({ isNew: false });
    const first = await processBachsDonation(buildDonation(), 'evt_test_donation', dependencies);
    const second = await processBachsDonation(buildDonation(), 'evt_test_donation', dependencies);

    assert.equal(first.jobId, second.jobId);
    assert.equal(first.donationId, second.donationId);
    assert.equal(second.isNew, false);
    assert.deepEqual(calls, { enqueue: 2, record: 2 });
    const migration = fs.readFileSync(require('node:path').join(__dirname, '../../db/migration_309_bachs_donation_recovery.sql'), 'utf8');
    assert.match(migration, /checkout_id text NOT NULL UNIQUE/i);
    assert.match(migration, /ON CONFLICT \(payment_intent_id\) DO NOTHING/i);
    assert.match(migration, /IF v_is_new THEN/i);
    assert.match(migration, /currency, status, payment_intent_id, payment_method/i);
    assert.match(migration, /'completed', v_job\.checkout_id, 'bachs'/i);
    assert.match(migration, /SET payment_method = 'bachs'/i);
  });

  test('keeps a verified payment queued when its fundraiser was deleted', async () => {
    const { calls, dependencies } = createDependencies({ fundraiserFound: false });
    const result = await processBachsDonation(buildDonation(), 'evt_test_donation', dependencies);
    assert.deepEqual(result, {
      jobId: 'job-1', donationId: null, isNew: false, fundraiserFound: false,
    });
    assert.equal(calls.enqueue, 1);
    assert.equal(calls.record, 1);
  });

  test('retries only unfinished processing stages and keeps stable email dedupe keys', async () => {
    const job = buildJob({
      raised_recalculated_at: '2026-12-05T00:00:00.000Z',
      comment_saved_at: '2026-12-05T00:00:01.000Z',
      receipt_email_started_at: '2026-12-05T00:00:02.000Z',
      receipt_processed_at: '2026-12-05T00:00:03.000Z',
    });
    const { calls, dependencies } = createJobDependencies({
      now: () => new Date('2026-12-05T01:00:00.000Z'),
    });

    const result = await processBachsDonationJob(job, dependencies);

    assert.deepEqual(result, { completed: true, waitingForFundraiser: false });
    assert.equal(calls.recalculate, 0);
    assert.equal(calls.comment, 0);
    assert.equal(calls.receipt.length, 0);
    assert.deepEqual(calls.certificate, [[
      'donation-1', 'bachs-donation-certificate/donation-1', null,
    ]]);
    assert.deepEqual(calls.notification, [[
      job,
      'bachs-donation-organizer/donation-1',
      'bachs-donation/donation-1/organizer',
      null,
    ]]);
    assert.equal(calls.complete, 1);
  });

  test('retries a failed receipt stage without repeating completed earlier work', async () => {
    const job = buildJob({
      raised_recalculated_at: '2026-12-05T00:00:00.000Z',
      comment_saved_at: '2026-12-05T00:00:01.000Z',
    });
    let receiptAttempts = 0;
    const exactEmailPayload = {
      from: 'Aldriva <donations@example.com>',
      to: 'ada@example.com',
      subject: 'Donation receipt',
      html: '<p>Thank you</p>',
      attachments: [{ filename: 'receipt.pdf', content: 'cGRm' }],
    };
    const { calls, dependencies } = createJobDependencies({
      processReceipt: async (donationId, delivery) => {
        calls.receipt.push([donationId, delivery.idempotencyKey, delivery.payload]);
        receiptAttempts += 1;
        if (receiptAttempts === 1) {
          await delivery.savePayload(exactEmailPayload);
          throw new Error('temporary');
        }
      },
      now: () => new Date('2026-12-05T01:00:00.000Z'),
    });

    await assert.rejects(processBachsDonationJob(job, dependencies), /temporary/);
    assert.ok(job.receipt_email_started_at);
    assert.deepEqual(job.receipt_email_payload, exactEmailPayload);
    await processBachsDonationJob(job, dependencies);

    assert.equal(calls.recalculate, 0);
    assert.equal(calls.comment, 0);
    assert.deepEqual(calls.receipt, [
      ['donation-1', 'bachs-donation-receipt/donation-1', null],
      ['donation-1', 'bachs-donation-receipt/donation-1', exactEmailPayload],
    ]);
    assert.deepEqual(calls.payloads, [['receipt_email_payload', exactEmailPayload]]);
    assert.equal(job.receipt_email_payload, null);
    assert.equal(calls.complete, 1);
  });

  test('skips a one-character public comment that violates the comments body check', async () => {
    const job = buildJob({ message: 'x' });
    const { calls, dependencies } = createJobDependencies();
    const result = await processBachsDonationJob(job, dependencies);

    assert.deepEqual(result, { completed: true, waitingForFundraiser: false });
    assert.equal(calls.comment, 0);
    assert.ok(job.comment_saved_at);
  });

  test('moves an ambiguous email retry outside Resend deduplication retention to manual review', async () => {
    const job = buildJob({
      raised_recalculated_at: '2026-12-04T00:00:00.000Z',
      comment_saved_at: '2026-12-04T00:00:01.000Z',
      receipt_email_started_at: '2026-12-04T00:00:00.000Z',
    });
    const { dependencies } = createJobDependencies({
      now: () => new Date('2026-12-05T00:00:00.000Z'),
    });
    await assert.rejects(
      processBachsDonationJob(job, dependencies),
      (error) => error instanceof BachsDonationManualReviewError && error.code === 'email_idempotency_window_elapsed'
    );
  });

  test('rejects payment amount and currency mismatches before recording', () => {
    assert.throws(
      () => validateBachsDonationPayment(buildEventData({ amount: '57.49' }), buildCheckout()),
      (error) => error instanceof BachsDonationValidationError && error.code === 'amount_or_currency_mismatch'
    );
    assert.throws(
      () => validateBachsDonationPayment(buildEventData({ currency: 'NGN' }), buildCheckout()),
      (error) => error instanceof BachsDonationValidationError && error.code === 'amount_or_currency_mismatch'
    );
  });

});
