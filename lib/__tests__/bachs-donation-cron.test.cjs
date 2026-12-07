'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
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

const cronRoutePath = path.resolve(__dirname, '../../app/api/cron/bachs-donations/route.ts');
const runnerPath = path.resolve(__dirname, '../bachs-donation-runner.ts');

function loadCronRoute(outcomes) {
  const jobs = outcomes.map((_outcome, index) => ({
    id: `job-${index + 1}`,
    lock_token: `lease-${index + 1}`,
    attempt_count: 1,
  }));
  const admin = {
    rpc(name) {
      assert.equal(name, 'claim_bachs_donation_processing_jobs');
      return {
        returns() {
          return Promise.resolve({ data: jobs, error: null });
        },
      };
    },
  };
  const mocks = {
    'server-only': {},
    'next/server': {
      NextResponse: { json: (body, init = {}) => ({ body, status: init.status || 200 }) },
    },
    '@/lib/supabase-admin': { createSupabaseAdmin: () => admin },
    '@/lib/cron-auth': { isAuthorizedCronRequest: () => true },
    '@/lib/bachs-donation-runner': {
      processClaimedBachsDonationJob: async () => outcomes.shift(),
    },
  };

  const originalLoad = Module._load;
  Module._load = function loadWithCronMocks(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[cronRoutePath];
    return require(cronRoutePath);
  } finally {
    Module._load = originalLoad;
    delete require.cache[cronRoutePath];
  }
}

test('cron counts every shared-runner outcome and reports retry-state failures', async () => {
  const route = loadCronRoute([
    'completed',
    'waitingForFundraiser',
    'needsReview',
    'retrying',
    'retryStateFailure',
  ]);

  const response = await route.GET({ headers: new Headers() });

  assert.equal(response.status, 500);
  assert.deepEqual(response.body, {
    claimed: 5,
    completed: 1,
    waitingForFundraiser: 1,
    retrying: 1,
    needsReview: 1,
    retryStateFailures: 1,
  });
});

test('cron returns 200 when every claimed job resolves durably', async () => {
  const route = loadCronRoute(['completed', 'completed']);

  const response = await route.GET({ headers: new Headers() });

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    claimed: 2,
    completed: 2,
    waitingForFundraiser: 0,
    retrying: 0,
    needsReview: 0,
    retryStateFailures: 0,
  });
});

test('cron returns 500 when a claimed job fails to persist its retry state', async () => {
  const route = loadCronRoute(['retryStateFailure']);

  const response = await route.POST({ headers: new Headers() });

  assert.equal(response.status, 500);
  assert.equal(response.body.claimed, 1);
  assert.equal(response.body.retryStateFailures, 1);
  assert.deepEqual(response.body, {
    claimed: 1,
    completed: 0,
    waitingForFundraiser: 0,
    retrying: 0,
    needsReview: 0,
    retryStateFailures: 1,
  });
});

test('cron returns 200 when every outcome is durable', async () => {
  const route = loadCronRoute([
    'completed',
    'retrying',
    'needsReview',
    'waitingForFundraiser',
  ]);

  const response = await route.GET({ headers: new Headers() });

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    claimed: 4,
    completed: 1,
    waitingForFundraiser: 1,
    retrying: 1,
    needsReview: 1,
    retryStateFailures: 0,
  });
});

test('the shared runner logs a retry-state write failure and reports retryStateFailure', async () => {
  const updateCalls = [];
  const queryFilters = [];
  const logged = [];
  const job = {
    id: 'job-1',
    checkout_id: 'chk_test_donation',
    donation_id: null,
    fundraiser_id: '11111111-1111-4111-8111-111111111111',
    donor_name: 'Ada Supporter',
    donor_email: 'ada@example.com',
    donor_user_id: null,
    message: null,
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
  };
  const admin = {
    rpc(name) {
      assert.equal(name, 'record_bachs_donation_from_processing_job');
      return {
        returns() {
          return Promise.resolve({ data: null, error: new Error('record unavailable') });
        },
      };
    },
    from(table) {
      assert.equal(table, 'bachs_donation_processing_jobs');
      return {
        update(values) {
          updateCalls.push(values);
          const builder = {
            eq(column, value) {
              queryFilters.push([column, value]);
              return builder;
            },
            select() { return builder; },
            async maybeSingle() {
              return { data: null, error: new Error('write unavailable') };
            },
          };
          return builder;
        },
      };
    },
  };
  const mocks = {
    'server-only': {},
    '@/lib/bachs-donation': require('../bachs-donation.ts'),
    '@/lib/supabase-admin': {
      createSupabaseAdmin: () => { throw new Error('runner must use the injected admin'); },
    },
    '@/lib/donations': { recalculateFundraiserRaised: async () => {} },
    '@/lib/receipt': { processDonationReceipt: async () => {} },
    '@/lib/certificate': { processDonationCertificate: async () => {} },
    '@/lib/donation-notifications': { notifyOrganizerOfDonation: async () => {} },
    '@/lib/site-url': { getSiteUrl: () => 'https://staging.example' },
  };

  const originalLoad = Module._load;
  const originalConsoleError = console.error;
  Module._load = function loadWithRunnerMocks(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[runnerPath];
    const { processClaimedBachsDonationJob } = require(runnerPath);
    console.error = (...args) => logged.push(args);

    const outcome = await processClaimedBachsDonationJob(admin, job);

    assert.equal(outcome, 'retryStateFailure');
    assert.equal(updateCalls.length, 1);
    assert.equal(updateCalls[0].status, 'pending');
    assert.equal(updateCalls[0].lock_token, null);
    assert.deepEqual(queryFilters, [['id', 'job-1'], ['lock_token', 'lease-1']]);
    assert.ok(
      logged.some(([message]) =>
        String(message).includes('Could not persist processing retry state')
      )
    );
  } finally {
    Module._load = originalLoad;
    console.error = originalConsoleError;
    delete require.cache[runnerPath];
  }
});
