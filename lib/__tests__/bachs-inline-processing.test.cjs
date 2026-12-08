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

const webhookRoutePath = path.resolve(__dirname, '../../app/api/webhooks/bachs/route.ts');
const runnerPath = path.resolve(__dirname, '../bachs-donation-runner.ts');
const cronClaimMigration = path.resolve(__dirname, '../../db/migration_314_bachs_claim_job_by_id.sql');
const recoveryMigration = path.resolve(__dirname, '../../db/migration_309_bachs_donation_recovery.sql');

const donorName = 'Ada Supporter';
const donorEmail = 'ada@example.com';
const donorMessage = 'For the new books';

function buildJob(overrides = {}) {
  return {
    id: 'job-1',
    checkout_id: 'chk_test_donation',
    donation_id: 'donation-1',
    fundraiser_id: '11111111-1111-4111-8111-111111111111',
    donor_name: donorName,
    donor_email: donorEmail,
    donor_user_id: null,
    message: donorMessage,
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

function insideWebhookRequest(request) {
  process.env.BACHS_WEBHOOK_SECRET = 'whsec_inline_test_secret';
  process.env.BACHS_API_KEY = 'sk_inline_test_key';

  const scheduled = [];
  const calls = { claim: [], process: [] };
  const admin = {
    rpc() {
      return { returns() { return Promise.resolve({ data: null, error: null }); } };
    },
    from(table) {
      assert.equal(table, 'fundraisers');
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: { currency: 'USD' }, error: null }),
      };
    },
  };
  const event = {
    id: 'evt_inline_1',
    type: 'collection.succeeded',
    data: {
      checkout_id: 'chk_test_donation',
      reference: 'aldriva_donation_22222222-2222-4222-8222-222222222222',
      metadata: { kind: 'donation' },
    },
  };
  const mocks = {
    'server-only': {},
    'next/server': {
      after: (callback) => { scheduled.push(callback); },
    },
    '@/lib/supabase-admin': { createSupabaseAdmin: () => admin },
    '@/lib/bachs': {
      createBachsClient: () => ({ checkoutSessions: { get: async () => ({
        metadata: { fundraiser_id: '11111111-1111-4111-8111-111111111111' },
      }) } }),
    },
    '@/lib/bachs-donation': {
      BachsDonationValidationError: class BachsDonationValidationError extends Error {},
      verifyBachsWebhook: () => event,
      validateBachsDonationPayment: () => ({}),
      processBachsDonation: async () => ({
        jobId: 'job-1',
        donationId: 'donation-1',
        isNew: true,
        fundraiserFound: true,
      }),
    },
    '@/lib/bachs-donation-runner': {
      claimBachsDonationJobById: async (_admin, jobId) => {
        calls.claim.push(jobId);
        return request.claim(jobId);
      },
      processClaimedBachsDonationJob: async (_admin, job) => {
        calls.process.push(job);
        return request.processJob(job);
      },
    },
  };

  const originalLoad = Module._load;
  Module._load = function loadWithWebhookMocks(moduleRequest, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, moduleRequest)) {
      return mocks[moduleRequest];
    }
    return originalLoad.call(this, moduleRequest, parent, isMain);
  };

  let route;
  try {
    delete require.cache[webhookRoutePath];
    route = require(webhookRoutePath);
  } finally {
    Module._load = originalLoad;
    delete require.cache[webhookRoutePath];
  }

  return {
    scheduled,
    calls,
    call: () => route.POST(new Request('https://aldriva.example/api/webhooks/bachs', {
      method: 'POST',
      body: '{}',
    })),
  };
}

function insideRunner() {
  const mocks = {
    'server-only': {},
    '@/lib/bachs-donation': require('../bachs-donation.ts'),
    '@/lib/supabase-admin': {
      createSupabaseAdmin: () => { throw new Error('runner must use the injected admin'); },
    },
    '@/lib/donations': { recalculateFundraiserRaised: async () => {} },
    '@/lib/receipt': {
      processDonationReceipt: async () => { throw new Error('temporary'); },
    },
    '@/lib/certificate': { processDonationCertificate: async () => {} },
    '@/lib/donation-notifications': { notifyOrganizerOfDonation: async () => {} },
    '@/lib/site-url': { getSiteUrl: () => 'https://aldriva.example' },
  };
  const originalLoad = Module._load;
  Module._load = function loadWithRunnerMocks(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    delete require.cache[runnerPath];
    return require(runnerPath);
  } finally {
    Module._load = originalLoad;
    delete require.cache[runnerPath];
  }
}

function createRunnerAdmin({ updateFails = false } = {}) {
  const updates = [];
  const filters = [];
  const admin = {
    rpc(name) {
      assert.equal(name, 'record_bachs_donation_from_processing_job');
      return {
        returns() {
          return Promise.resolve({
            data: [{
              donation_id: 'donation-1',
              donor_user_id: null,
              is_new: true,
              fundraiser_found: true,
            }],
            error: null,
          });
        },
      };
    },
    from(table) {
      if (table === 'comments') {
        return { upsert: async () => ({ error: null }) };
      }
      assert.equal(table, 'bachs_donation_processing_jobs');
      return {
        update(values) {
          updates.push(values);
          const builder = {
            eq(column, value) {
              filters.push([column, value]);
              return builder;
            },
            select() { return builder; },
            async maybeSingle() {
              return updateFails
                ? { data: null, error: new Error('write unavailable') }
                : { data: { id: 'job-1' }, error: null };
            },
          };
          return builder;
        },
      };
    },
  };
  return { admin, updates, filters };
}

test('the webhook schedules the runner for its own job after acknowledging', async () => {
  const harness = insideWebhookRequest({
    claim: () => buildJob(),
    processJob: async () => 'completed',
  });

  const response = await harness.call();

  assert.equal(response.status, 200);
  assert.equal(harness.scheduled.length, 1);
  assert.deepEqual(harness.calls, { claim: [], process: [] });

  await harness.scheduled[0]();

  assert.deepEqual(harness.calls.claim, ['job-1']);
  assert.deepEqual(harness.calls.process.map((job) => job.id), ['job-1']);
});

test('a failing inline run leaves the job to cron and the webhook still returns 200', async () => {
  const harness = insideWebhookRequest({
    claim: () => buildJob(),
    processJob: async () => { throw new Error('runner blew up'); },
  });
  const logged = [];
  const originalConsoleError = console.error;
  console.error = (...args) => logged.push(args);

  try {
    const response = await harness.call();
    assert.equal(response.status, 200);

    await assert.doesNotReject(harness.scheduled[0]());
    assert.ok(
      logged.some(([message]) =>
        String(message).includes('Inline donation processing failed')
      )
    );
    assert.ok(logged.some(([, details]) => details && details.jobId === 'job-1'));
  } finally {
    console.error = originalConsoleError;
  }
});

test('a failed claim RPC cannot change the webhook response', async () => {
  const harness = insideWebhookRequest({
    claim: () => { throw new Error('claim_bachs_donation_processing_job is missing'); },
    processJob: async () => 'completed',
  });
  const logged = [];
  const originalConsoleError = console.error;
  console.error = (...args) => logged.push(args);

  try {
    const response = await harness.call();
    assert.equal(response.status, 200);
    await assert.doesNotReject(harness.scheduled[0]());
    assert.ok(
      logged.some(([message]) =>
        String(message).includes('Inline donation processing failed')
      )
    );
    assert.ok(logged.some(([, details]) =>
      details && details.errorName === 'Error'
    ));
  } finally {
    console.error = originalConsoleError;
  }
});

test('the webhook runs nothing when the job is already leased or completed', async () => {
  const harness = insideWebhookRequest({
    claim: () => null,
    processJob: async () => 'completed',
  });

  const response = await harness.call();
  assert.equal(response.status, 200);

  await harness.scheduled[0]();

  assert.deepEqual(harness.calls.claim, ['job-1']);
  assert.deepEqual(harness.calls.process, []);
});

test('duplicate webhook deliveries do not process the same job twice', async () => {
  let claimed = 0;
  const harness = insideWebhookRequest({
    claim: () => {
      claimed += 1;
      return claimed === 1 ? buildJob() : null;
    },
    processJob: async () => 'completed',
  });

  const first = await harness.call();
  const second = await harness.call();
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(harness.scheduled.length, 2);

  await harness.scheduled[0]();
  await harness.scheduled[1]();

  assert.deepEqual(harness.calls.claim, ['job-1', 'job-1']);
  assert.equal(harness.calls.process.length, 1);
});

test('a failed inline stage releases the lease into pending retry state without logging donor data', async () => {
  const { admin, updates, filters } = createRunnerAdmin();
  const { processClaimedBachsDonationJob } = insideRunner();
  const logged = [];
  const originalConsole = {
    error: console.error,
    log: console.log,
    warn: console.warn,
  };
  console.error = (...args) => logged.push(['error', args]);
  console.log = (...args) => logged.push(['log', args]);
  console.warn = (...args) => logged.push(['warn', args]);

  try {
    const outcome = await processClaimedBachsDonationJob(admin, buildJob());

    assert.equal(outcome, 'retrying');
    const retryUpdate = updates[updates.length - 1];
    assert.equal(retryUpdate.status, 'pending');
    assert.equal(retryUpdate.last_error, 'Error');
    assert.equal(retryUpdate.lock_token, null);
    assert.equal(retryUpdate.locked_until, null);
    assert.ok(Date.parse(retryUpdate.next_attempt_at) > Date.now());
    assert.ok(filters.some(([column, value]) => column === 'id' && value === 'job-1'));
    assert.ok(filters.every(([column]) => column === 'id' || column === 'lock_token'));
    assert.deepEqual(filters.slice(-2), [['id', 'job-1'], ['lock_token', 'lease-1']]);

    const serialized = JSON.stringify(logged);
    assert.ok(logged.length > 0);
    assert.ok(!serialized.includes(donorEmail), 'donor email must never be logged');
    assert.ok(!serialized.includes(donorName), 'donor name must never be logged');
    assert.ok(!serialized.includes(donorMessage), 'donor message must never be logged');
  } finally {
    console.error = originalConsole.error;
    console.log = originalConsole.log;
    console.warn = originalConsole.warn;
  }
});

test('the inline claim cannot take a job a cron worker already leased', () => {
  const claimSql = fs.readFileSync(cronClaimMigration, 'utf8');
  const recoverySql = fs.readFileSync(recoveryMigration, 'utf8');

  // Both claim paths must share the lease columns and predicates, so the row can
  // only be taken once.
  for (const sql of [claimSql, recoverySql]) {
    assert.match(sql, /status = 'pending'/);
    assert.match(sql, /next_attempt_at <= now\(\)/);
    assert.match(sql, /locked_until IS NULL OR j\.locked_until < now\(\)/);
    assert.match(sql, /FOR UPDATE SKIP LOCKED/);
    assert.match(sql, /lock_token = gen_random_uuid\(\)/);
    assert.match(sql, /locked_until = now\(\) \+ interval '10 minutes'/);
    assert.match(sql, /attempt_count = j\.attempt_count \+ 1/);
  }
  assert.match(claimSql, /WHERE j\.id = p_job_id/);
  assert.match(claimSql, /auth\.role\(\)/);
});

test('recording the same job again returns is_new=false and inserts no second donation row', () => {
  const sql = fs.readFileSync(recoveryMigration, 'utf8');
  const functionStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.record_bachs_donation_from_processing_job');
  assert.ok(functionStart >= 0);
  const bodyStart = sql.indexOf('BEGIN', functionStart);
  const bodyEnd = sql.indexOf('END;\n$$;', bodyStart);
  assert.ok(bodyStart >= 0 && bodyEnd > bodyStart);
  const body = sql.slice(bodyStart, bodyEnd);

  const earlyReturnIndex = body.indexOf('IF v_job.donation_id IS NOT NULL THEN');
  const earlyReturnMarker = body.indexOf(
    'RETURN QUERY SELECT v_job.donation_id, v_donor_user_id, false, true;'
  );
  const insertIndex = body.indexOf('INSERT INTO public.donations');

  assert.ok(earlyReturnIndex >= 0, 'already-recorded short circuit must exist');
  assert.ok(earlyReturnMarker > earlyReturnIndex, 'short circuit must report is_new=false');
  assert.ok(
    earlyReturnIndex < insertIndex,
    'the already-recorded short circuit must run before any donation insert'
  );
  assert.ok(
    earlyReturnMarker < insertIndex,
    'the is_new=false return must be reachable before the insert'
  );
  assert.match(body.slice(insertIndex), /ON CONFLICT \(payment_intent_id\) DO NOTHING/);
});
