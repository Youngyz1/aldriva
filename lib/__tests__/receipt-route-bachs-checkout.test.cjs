/**
 * Receipt route guest authorization for Bachs donations.
 *
 * Bachs stores the checkout ID as donations.payment_intent_id. Guests may
 * download the receipt only by presenting the matching checkout_id for a
 * Bachs donation (payment_method === "bachs").
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key';

const ROOT = path.resolve(__dirname, '../..');
const DONATION_ID = '11111111-1111-4111-8111-111111111111';
const CHECKOUT_ID = 'chk_bachs_donation_123';

function compileRoute(mocks) {
  const filename = path.join(ROOT, 'app/api/receipts/[id]/route.ts');
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: filename,
  }).outputText;
  const mockedRequire = (request) => {
    if (Object.hasOwn(mocks, request)) return mocks[request];
    return require(request);
  };
  const compiledModule = { exports: {} };
  new Function('module', 'exports', 'require', output)(
    compiledModule,
    compiledModule.exports,
    mockedRequire
  );
  return compiledModule.exports;
}

function makeAdmin({ donation, fundraiser, organizer }) {
  return {
    from(table) {
      const state = { table, filters: [] };
      const q = {
        select() { return q; },
        eq(field, value) { state.filters.push([field, value]); return q; },
        async single() {
          if (state.table === 'donations') {
            const id = state.filters.find(([f]) => f === 'id')?.[1];
            if (id === donation.id) return { data: donation, error: null };
            return { data: null, error: { message: 'not found' } };
          }
          if (state.table === 'fundraisers') {
            return { data: fundraiser, error: null };
          }
          if (state.table === 'organizers') {
            return { data: organizer, error: null };
          }
          return { data: null, error: { message: 'unexpected table' } };
        },
      };
      return q;
    },
  };
}

function buildRoute(overrides = {}) {
  const donation = overrides.donation || {
    id: DONATION_ID,
    donor_name: 'Ada Supporter',
    donor_email: 'ada@example.com',
    amount: 57.5,
    currency: 'USD',
    created_at: '2026-12-05T00:00:00.000Z',
    payment_intent_id: CHECKOUT_ID,
    payment_method: 'bachs',
    fundraiser_id: 'fundraiser-1',
  };
  const fundraiser = overrides.fundraiser || { title: 'Community Library', organizer_id: 'org-1' };
  const organizer = overrides.organizer || {
    user_id: 'organizer-user-1',
    name: 'Organizer',
    organization_name: null,
    nonprofit_registration_number: null,
    tax_id: null,
  };
  const rateLimitCalls = [];
  const pdfCalls = [];
  const stripeCalls = [];

  const route = compileRoute({
    'server-only': {},
    'next/server': {
      NextRequest: class NextRequest {},
      NextResponse: class NextResponse extends Response {
        constructor(body, init) {
          super(body, init);
        }
        static json(body, init) {
          return new Response(JSON.stringify(body), {
            status: init?.status || 200,
            headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
          });
        }
      },
    },
    '@supabase/supabase-js': {
      createClient: () => makeAdmin({ donation, fundraiser, organizer }),
    },
    '@/lib/supabase-server': {
      createSupabaseServer: async () => ({
        auth: {
          getUser: async () => ({ data: { user: null } }),
        },
      }),
    },
    '@/lib/rate-limit': {
      enforceRateLimit: async (...args) => {
        rateLimitCalls.push(args);
        return null;
      },
    },
    '@/lib/receipt': {
      generateReceiptPdf: async (...args) => {
        pdfCalls.push(args);
        return Buffer.from('%PDF-1.4 test');
      },
    },
    stripe: class Stripe {
      checkout = {
        sessions: {
          retrieve: async (...args) => {
            stripeCalls.push(args);
            throw new Error('Stripe should not be called for Bachs checkout_id auth');
          },
        },
      };
    },
  });

  return { route, rateLimitCalls, pdfCalls, stripeCalls };
}

async function get(route, url) {
  const request = { nextUrl: new URL(url) };
  return route.GET(request, { params: Promise.resolve({ id: DONATION_ID }) });
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
});

test('authorizes a guest receipt download when checkout_id matches a bachs donation payment_intent_id', async () => {
  const { route, pdfCalls, stripeCalls } = buildRoute();

  const response = await get(
    route,
    `http://localhost/api/receipts/${DONATION_ID}?checkout_id=${encodeURIComponent(CHECKOUT_ID)}`
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(pdfCalls.length, 1);
  assert.equal(stripeCalls.length, 0);
});

test('returns 403 for a wrong Bachs checkout_id', async () => {
  const { route, pdfCalls } = buildRoute();

  const response = await get(
    route,
    `http://localhost/api/receipts/${DONATION_ID}?checkout_id=chk_wrong`
  );
  const body = await response.json();

  assert.equal(response.status, 403);
  assert.equal(body.error, 'Access denied.');
  assert.equal(pdfCalls.length, 0);
});

test('returns 403 when no Bachs checkout_id is provided and there is no other guest auth', async () => {
  const { route, pdfCalls } = buildRoute();

  const response = await get(route, `http://localhost/api/receipts/${DONATION_ID}`);
  const body = await response.json();

  assert.equal(response.status, 403);
  assert.equal(body.error, 'Access denied.');
  assert.equal(pdfCalls.length, 0);
});

test('returns 403 when checkout_id matches payment_intent_id but payment_method is not bachs', async () => {
  const { route, pdfCalls } = buildRoute({
    donation: {
      id: DONATION_ID,
      donor_name: 'Ada Supporter',
      donor_email: 'ada@example.com',
      amount: 57.5,
      currency: 'USD',
      created_at: '2026-12-05T00:00:00.000Z',
      payment_intent_id: CHECKOUT_ID,
      payment_method: 'stripe',
      fundraiser_id: 'fundraiser-1',
    },
  });

  const response = await get(
    route,
    `http://localhost/api/receipts/${DONATION_ID}?checkout_id=${encodeURIComponent(CHECKOUT_ID)}`
  );
  const body = await response.json();

  assert.equal(response.status, 403);
  assert.equal(body.error, 'Access denied.');
  assert.equal(pdfCalls.length, 0);
});

test('returns 403 when checkout_id contains invalid characters', async () => {
  const { route, pdfCalls } = buildRoute();

  for (const badCheckoutId of ['a b', 'a/b']) {
    const response = await get(
      route,
      `http://localhost/api/receipts/${DONATION_ID}?checkout_id=${encodeURIComponent(badCheckoutId)}`
    );
    const body = await response.json();

    assert.equal(response.status, 403, badCheckoutId);
    assert.equal(body.error, 'Access denied.', badCheckoutId);
  }

  assert.equal(pdfCalls.length, 0);
});
