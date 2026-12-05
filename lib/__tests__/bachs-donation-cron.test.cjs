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

test('cron logs a retry-state write failure and returns a monitored error', async () => {
  const updateCalls = [];
  const queryFilters = [];
  const logged = [];
  const job = { id: 'job-1', lock_token: 'lease-1', attempt_count: 1 };
  const claimResult = {
    data: [job],
    error: null,
    returns() { return this; },
  };
  const admin = {
    rpc(name) {
      assert.equal(name, 'claim_bachs_donation_processing_jobs');
      return claimResult;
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

  const originalLoad = Module._load;
  const originalConsoleError = console.error;
  const routePath = path.resolve(__dirname, '../../app/api/cron/bachs-donations/route.ts');
  delete require.cache[routePath];
  Module._load = function loadWithCronMocks(request, parent, isMain) {
    if (request === 'server-only') return {};
    if (request === 'next/server') {
      return { NextResponse: { json: (body, init = {}) => ({ body, status: init.status || 200 }) } };
    }
    if (request === '@/lib/supabase-admin') return { createSupabaseAdmin: () => admin };
    if (request === '@/lib/cron-auth') return { isAuthorizedCronRequest: () => true };
    if (request === '@/lib/bachs-donation') {
      return {
        BachsDonationManualReviewError: class BachsDonationManualReviewError extends Error {},
        processBachsDonationJob: async () => { throw new Error('receipt delivery failed'); },
      };
    }
    if (request === '@/lib/donations') return { recalculateFundraiserRaised: async () => {} };
    if (request === '@/lib/receipt') return { processDonationReceipt: async () => {} };
    if (request === '@/lib/certificate') return { processDonationCertificate: async () => {} };
    if (request === '@/lib/donation-notifications') return { notifyOrganizerOfDonation: async () => {} };
    if (request === '@/lib/site-url') return { getSiteUrl: () => 'https://staging.example' };
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const route = require(routePath);
    console.error = (...args) => logged.push(args);
    const response = await route.GET({ headers: new Headers() });

    assert.equal(response.status, 500);
    assert.equal(response.body.retryStateFailures, 1);
    assert.equal(updateCalls.length, 1);
    assert.equal(updateCalls[0].status, 'pending');
    assert.equal(updateCalls[0].lock_token, null);
    assert.deepEqual(queryFilters, [['id', 'job-1'], ['lock_token', 'lease-1']]);
    assert.ok(logged.some(([message]) => String(message).includes('Could not persist recovery retry state')));
  } finally {
    Module._load = originalLoad;
    console.error = originalConsoleError;
    delete require.cache[routePath];
  }
});
