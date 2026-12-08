'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

require.extensions['.ts'] = function compileTypeScript(module, filename) {
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const repoRoot = path.resolve(__dirname, '../..');

function loadRoute({ donations, fundraiser, organizer, limitResponse = null }) {
  const filters = [];
  const selected = [];
  const rateLimits = [];
  let adminCalls = 0;
  const rows = { donations, fundraisers: fundraiser, organizers: organizer };
  const admin = {
    from(table) {
      selected.push(table);
      const query = {
        select(columns) {
          filters.push(['select', columns]);
          return query;
        },
        eq(column, value) {
          filters.push([table, column, value]);
          return query;
        },
        async maybeSingle() {
          const value = rows[table];
          return { data: value ?? null, error: null };
        },
      };
      return query;
    },
  };
  const originalLoad = Module._load;
  const routePath = path.join(repoRoot, 'app/api/donate/bachs/status/route.ts');
  delete require.cache[routePath];
  Module._load = function loadWithMocks(request, parent, isMain) {
    if (request === 'server-only') return {};
    if (request === 'next/server') {
      return {
        NextResponse: {
          json: (body, init = {}) => ({
            body,
            status: init.status || 200,
            headers: init.headers || {},
          }),
        },
      };
    }
    if (request === '@/lib/supabase-admin') {
      return { createSupabaseAdmin: () => { adminCalls += 1; return admin; } };
    }
    if (request === '@/lib/rate-limit') {
      return {
        enforceRateLimit: async (name) => {
          rateLimits.push(name);
          return limitResponse;
        },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return {
      route: require(routePath),
      filters,
      selected,
      rateLimits,
      get adminCalls() { return adminCalls; },
    };
  } finally {
    Module._load = originalLoad;
  }
}

function requestFor(checkoutId = 'chk_test_123') {
  return {
    nextUrl: {
      searchParams: new URLSearchParams(
        checkoutId ? `checkout_id=${encodeURIComponent(checkoutId)}` : ''
      ),
    },
  };
}

test('Bachs status endpoint reports pending until a completed Bachs donation is recorded', async () => {
  const fixture = loadRoute({ donations: null });
  const response = await fixture.route.GET(requestFor());

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { status: 'pending' });
  assert.deepEqual(fixture.rateLimits, ['bachsDonationStatus']);
  assert.ok(fixture.filters.some((filter) => filter[1] === 'payment_intent_id' && filter[2] === 'chk_test_123'));
  assert.ok(fixture.filters.some((filter) => filter[1] === 'payment_method' && filter[2] === 'bachs'));
  assert.ok(fixture.filters.some((filter) => filter[1] === 'status' && filter[2] === 'completed'));
});

test('Bachs status endpoint confirms only a recorded donation and supplies receipt details', async () => {
  const fixture = loadRoute({
    donations: { id: 'donation-1', fundraiser_id: 'fundraiser-1', amount: '1.00' },
    fundraiser: { organizer_id: 'organizer-1' },
    organizer: {
      organization_name: 'Community Library',
      nonprofit_registration_number: 'REG-123',
    },
  });
  const response = await fixture.route.GET(requestFor());

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    status: 'confirmed',
    donationId: 'donation-1',
    amount: '1.00',
    isNonprofit: true,
  });
  assert.deepEqual(fixture.selected, ['donations', 'fundraisers', 'organizers']);
});

test('Bachs status endpoint rate limits checkout ID polling before database access', async () => {
  const limited = { status: 429 };
  const fixture = loadRoute({ donations: null, limitResponse: limited });
  const response = await fixture.route.GET(requestFor());

  assert.equal(response, limited);
  assert.equal(fixture.adminCalls, 0);
});

test('Bachs status endpoint rejects malformed checkout IDs without querying Supabase', async () => {
  const fixture = loadRoute({ donations: null });
  const response = await fixture.route.GET(requestFor('invalid/id'));

  assert.equal(response.status, 400);
  assert.equal(fixture.adminCalls, 0);
  assert.equal(fixture.rateLimits.length, 0);
});

test('Bachs polling waits through pending and returns confirmed receipt information', async () => {
  const { waitForBachsDonationConfirmation } = require('../bachs-donation-status.ts');
  const responses = [
    { status: 'pending' },
    { status: 'confirmed', donationId: 'donation-1', amount: '1.00', isNonprofit: false },
  ];
  const urls = [];
  let now = 0;
  const result = await waitForBachsDonationConfirmation('chk_test_123', {
    timeoutMs: 100,
    intervalMs: 10,
    now: () => now,
    sleep: async (milliseconds) => { now += milliseconds; },
    fetcher: async (url) => {
      urls.push(url);
      const body = responses.shift();
      return { ok: true, json: async () => body };
    },
  });

  assert.deepEqual(result, {
    status: 'confirmed',
    donationId: 'donation-1',
    amount: '1.00',
    isNonprofit: false,
  });
  assert.equal(urls.length, 2);
  assert.match(urls[0], /checkout_id=chk_test_123/);
});

test('Bachs polling times out on pending or incomplete confirmation responses', async () => {
  const { waitForBachsDonationConfirmation } = require('../bachs-donation-status.ts');
  let now = 0;
  const result = await waitForBachsDonationConfirmation('chk_test_123', {
    timeoutMs: 20,
    intervalMs: 10,
    now: () => now,
    sleep: async (milliseconds) => { now += milliseconds; },
    fetcher: async () => ({
      ok: true,
      json: async () => ({ status: 'confirmed' }),
    }),
  });

  assert.deepEqual(result, { status: 'timed_out' });
});


test('Bachs polling aborts an active status request', async () => {
  const { waitForBachsDonationConfirmation } = require('../bachs-donation-status.ts');
  const controller = new AbortController();
  let requestSignal;

  const polling = waitForBachsDonationConfirmation('chk_test_123', {
    signal: controller.signal,
    fetcher: async (_url, init) => {
      requestSignal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true }
        );
      });
    },
  });

  assert.ok(requestSignal);
  controller.abort();

  assert.deepEqual(await polling, { status: 'aborted' });
});


test('Bachs polling aborts during the wait between status requests', async () => {
  const { waitForBachsDonationConfirmation } = require('../bachs-donation-status.ts');
  const controller = new AbortController();
  let markSleepStarted;

  const sleepStarted = new Promise((resolve) => {
    markSleepStarted = resolve;
  });

  const polling = waitForBachsDonationConfirmation('chk_test_123', {
    signal: controller.signal,
    intervalMs: 1000,
    fetcher: async () => ({
      ok: true,
      json: async () => ({ status: 'pending' }),
    }),
    sleep: async (_milliseconds, signal) => {
      await new Promise((resolve) => {
        signal.addEventListener('abort', resolve, { once: true });
        markSleepStarted();
      });
    },
  });

  await sleepStarted;
  controller.abort();

  assert.deepEqual(await polling, { status: 'aborted' });
});

test('Bachs polling honors Retry-After and continues after a 429', async () => {
  const { waitForBachsDonationConfirmation } = require('../bachs-donation-status.ts');
  const waits = [];
  let now = 0;
  const responses = [
    {
      ok: false,
      status: 429,
      headers: { get: (name) => name === 'Retry-After' ? '7' : null },
      json: async () => ({ error: 'rate limited' }),
    },
    {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        status: 'confirmed',
        donationId: 'donation-1',
        amount: '1.00',
        isNonprofit: false,
      }),
    },
  ];

  const result = await waitForBachsDonationConfirmation('chk_test_123', {
    timeoutMs: 20_000,
    intervalMs: 2_000,
    maxAttempts: 5,
    now: () => now,
    sleep: async (milliseconds) => { waits.push(milliseconds); now += milliseconds; },
    fetcher: async () => responses.shift(),
  });

  assert.deepEqual(result, {
    status: 'confirmed',
    donationId: 'donation-1',
    amount: '1.00',
    isNonprofit: false,
  });
  assert.deepEqual(waits, [7_000]);
});

test('Bachs polling exponentially backs off when 429 has no Retry-After', async () => {
  const { waitForBachsDonationConfirmation } = require('../bachs-donation-status.ts');
  const waits = [];
  let now = 0;
  let calls = 0;
  const result = await waitForBachsDonationConfirmation('chk_test_123', {
    timeoutMs: 30_000,
    intervalMs: 2_000,
    maxAttempts: 3,
    now: () => now,
    sleep: async (milliseconds) => { waits.push(milliseconds); now += milliseconds; },
    fetcher: async () => {
      calls += 1;
      return {
        ok: false,
        status: 429,
        headers: { get: () => null },
      };
    },
  });

  assert.deepEqual(result, { status: 'timed_out' });
  assert.equal(calls, 3);
  assert.deepEqual(waits, [2_000, 4_000]);
});

test('Bachs polling stops at its explicit attempt bound even if time does not advance', async () => {
  const { waitForBachsDonationConfirmation } = require('../bachs-donation-status.ts');
  let calls = 0;
  const result = await waitForBachsDonationConfirmation('chk_test_123', {
    timeoutMs: 60_000,
    intervalMs: 2_000,
    maxAttempts: 3,
    now: () => 0,
    sleep: async () => {},
    fetcher: async () => {
      calls += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ status: 'pending' }),
      };
    },
  });

  assert.deepEqual(result, { status: 'timed_out' });
  assert.equal(calls, 3);
});

test('donate page keeps one active Bachs poller and the status limit covers one manual retry', () => {
  const page = fs.readFileSync(path.join(repoRoot, 'app/fundraisers/[slug]/donate/DonatePage.tsx'), 'utf8');
  const rateLimit = fs.readFileSync(path.join(repoRoot, 'lib/rate-limit.ts'), 'utf8');

  assert.ok(page.includes('if (active?.checkoutId === checkoutId) return;'));
  assert.ok(page.includes('active.controller.abort();'));
  assert.ok(page.includes('timeoutMs: 60_000'));
  assert.ok(page.includes('intervalMs: 2_000'));
  assert.ok(page.includes('maxAttempts: 30'));
  assert.match(rateLimit, /bachsDonationStatus:\s*\{\s*limit:\s*80,\s*windowSeconds:\s*600\s*\}/);
});
