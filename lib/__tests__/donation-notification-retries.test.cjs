const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const repoRoot = path.resolve(__dirname, "../..");
const serviceRoleKey = "test-only-service-role-key";
const supabaseUrl = "https://supabase.test.invalid";

function loadTypeScript(filename, mocks) {
  const absolutePath = path.resolve(repoRoot, filename);
  const source = fs.readFileSync(absolutePath, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: absolutePath,
  }).outputText;
  const compiledModule = new Module(absolutePath, module);
  compiledModule.filename = absolutePath;
  compiledModule.paths = Module._nodeModulePaths(path.dirname(absolutePath));

  const originalLoad = Module._load;
  Module._load = function loadWithMocks(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    compiledModule._compile(output, absolutePath);
  } finally {
    Module._load = originalLoad;
  }

  return compiledModule.exports;
}

function createPostgrestMock() {
  const rows = [];
  const writes = [];
  let failuresRemaining = 0;

  return {
    rows,
    writes,
    failNextWrite() {
      failuresRemaining += 1;
    },
    fetch: async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/rest/v1/notifications") && init.method === "POST") {
        const headers = new Headers(init.headers);
        const row = JSON.parse(String(init.body));
        writes.push({
          row,
          onConflict: url.searchParams.get("on_conflict"),
          prefer: headers.get("Prefer"),
        });

        if (failuresRemaining > 0) {
          failuresRemaining -= 1;
          return new Response(JSON.stringify({
            code: "TEST_WRITE_FAILED",
            message: "Simulated notification persistence failure",
            details: null,
            hint: null,
          }), {
            status: 500,
            headers: { "content-type": "application/json" },
          });
        }

        const duplicate = row.dedupe_key && rows.some((existing) =>
          existing.dedupe_key === row.dedupe_key
        );
        if (!duplicate) rows.push(row);

        // PostgREST returns a successful empty 201 for an ignored duplicate.
        return new Response(null, { status: 201 });
      }

      return new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  };
}

function createAdminMock(state) {
  const rowsByTable = {
    fundraisers: {
      title: "Community Library",
      slug: "community-library",
      organizer_id: null,
      user_id: "organizer-user-1",
    },
    organizers: null,
    profiles: null,
  };

  return {
    from(table) {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        maybeSingle: async () => ({
          data: table === "profiles"
            ? { preferences: state.preferences }
            : rowsByTable[table] ?? null,
          error: null,
        }),
      };
    },
    auth: {
      admin: {
        getUserById: async () => ({
          data: { user: state.userEmail ? { email: state.userEmail } : null },
          error: null,
        }),
      },
    },
  };
}

async function withFixture(options, action) {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const originalEnv = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
  };
  const postgrest = createPostgrestMock();
  const resendCalls = [];
  const resendConstructedWith = [];
  const sendResults = [...(options.sendResults || [])];
  const state = {
    preferences: options.preferences ?? { notify_donation: true },
    userEmail: options.userEmail ?? "organizer@example.com",
  };
  const clientFactoryCalls = [];

  globalThis.fetch = postgrest.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = supabaseUrl;
  process.env.SUPABASE_SERVICE_ROLE_KEY = serviceRoleKey;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-only-anon-key";
  if (options.resendKey === false) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = "test-only-resend-key";
  console.error = () => {};

  class FakeResend {
    constructor(apiKey) {
      resendConstructedWith.push(apiKey);
      this.emails = {
        send: async (payload, sendOptions) => {
          resendCalls.push({ payload, options: sendOptions });
          return sendResults.length
            ? sendResults.shift()
            : { data: { id: "test-email-id" }, error: null };
        },
      };
    }
  }

  try {
    const supabasePackage = require("@supabase/supabase-js");
    const notificationModule = loadTypeScript("lib/notifications.ts", {
      "server-only": {},
      "@supabase/supabase-js": {
        ...supabasePackage,
        createClient: (...args) => {
          clientFactoryCalls.push(args);
          return supabasePackage.createClient(...args);
        },
      },
      resend: { Resend: FakeResend },
      "@/config/branding": {
        BRAND: { name: "Aldriva", contactEmail: "hello@aldriva.example" },
      },
    });
    const donationNotificationModule = loadTypeScript("lib/donation-notifications.ts", {
      "server-only": {},
      "@/lib/supabase-admin": {
        createSupabaseAdmin: () => createAdminMock(state),
      },
      "@/lib/notifications": notificationModule,
    });

    await action({
      notificationModule,
      donationNotificationModule,
      postgrest,
      resendCalls,
      resendConstructedWith,
      clientFactoryCalls,
      state,
    });
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const donationParams = {
  fundraiserId: "fundraiser-1",
  donorName: "Ada Supporter",
  amount: 50,
  currency: "USD",
  message: "For the new books",
  base: "https://aldriva.example",
};

test("Bachs retry sends a saved email after Supabase ignores the duplicate notification", async () => {
  await withFixture({
    sendResults: [
      { data: null, error: { message: "Temporary Resend failure" } },
      { data: { id: "retried-email" }, error: null },
    ],
  }, async ({ donationNotificationModule, postgrest, resendCalls, clientFactoryCalls }) => {
    const savedPayloads = [];
    const params = {
      ...donationParams,
      dedupeKey: "bachs-donation/donation-1/organizer",
      emailIdempotencyKey: "bachs-donation-organizer/donation-1",
      throwOnFailure: true,
      persistEmailPayload: async (payload) => savedPayloads.push(payload),
    };

    await assert.rejects(
      donationNotificationModule.notifyOrganizerOfDonation(params),
      /Notification email failed\./
    );
    assert.equal(savedPayloads.length, 1, "the exact payload is persisted before the first send");

    await donationNotificationModule.notifyOrganizerOfDonation({
      ...params,
      emailPayload: savedPayloads[0],
    });

    assert.equal(postgrest.writes.length, 2);
    assert.equal(postgrest.rows.length, 1, "the duplicate conflict does not create a second row");
    assert.ok(postgrest.writes.every((write) =>
      write.onConflict === "dedupe_key" && write.prefer?.includes("resolution=ignore-duplicates")
    ));
    assert.equal(resendCalls.length, 2, "email is attempted again after the successful duplicate upsert");
    assert.deepEqual(resendCalls[1].payload, savedPayloads[0]);
    assert.deepEqual(resendCalls.map((call) => call.options), [
      { idempotencyKey: "bachs-donation-organizer/donation-1" },
      { idempotencyKey: "bachs-donation-organizer/donation-1" },
    ]);
    assert.deepEqual(clientFactoryCalls[0], [supabaseUrl, serviceRoleKey]);
  });
});

test("Stripe donation notifications keep their existing insert, preference, and email behavior", async () => {
  await withFixture({}, async ({ donationNotificationModule, postgrest, resendCalls }) => {
    await donationNotificationModule.notifyOrganizerOfDonation(donationParams);

    assert.equal(postgrest.rows.length, 1);
    assert.equal(postgrest.writes[0].onConflict, null, "Stripe keeps the ordinary insert path");
    assert.equal(resendCalls.length, 1);
    assert.equal(resendCalls[0].options, undefined, "Stripe does not gain a Bachs idempotency key");

    const stripeRoute = fs.readFileSync(
      path.join(repoRoot, "app/api/webhooks/stripe/route.ts"),
      "utf8"
    );
    assert.match(stripeRoute, /notifyOrganizerOfDonation as sendDonationNotification/);
    assert.match(stripeRoute, /return sendDonationNotification\(params\)/);
  });

  await withFixture({ preferences: { notify_donation: false } }, async ({
    donationNotificationModule,
    postgrest,
    resendCalls,
  }) => {
    await donationNotificationModule.notifyOrganizerOfDonation(donationParams);
    assert.equal(postgrest.rows.length, 1, "Stripe still persists the in-app notification");
    assert.equal(resendCalls.length, 0, "Stripe still honors the donation-email preference");
  });
});

test("Bachs retry honors a current organizer opt-out even when a payload was saved", async () => {
  await withFixture({
    sendResults: [{ data: null, error: { message: "Temporary Resend failure" } }],
  }, async ({ donationNotificationModule, postgrest, resendCalls, state }) => {
    const savedPayloads = [];
    const params = {
      ...donationParams,
      dedupeKey: "bachs-donation/donation-1/organizer",
      emailIdempotencyKey: "bachs-donation-organizer/donation-1",
      throwOnFailure: true,
      persistEmailPayload: async (payload) => savedPayloads.push(payload),
    };

    await assert.rejects(
      donationNotificationModule.notifyOrganizerOfDonation(params),
      /Notification email failed\./
    );
    state.preferences = { notify_donation: false };

    await donationNotificationModule.notifyOrganizerOfDonation({
      ...params,
      emailPayload: savedPayloads[0],
    });

    assert.equal(postgrest.rows.length, 1);
    assert.equal(resendCalls.length, 1, "the opted-out retry does not deliver the saved email");
  });
});

test("a failed notification write never sends the donation email", async () => {
  await withFixture({}, async ({ donationNotificationModule, postgrest, resendCalls }) => {
    postgrest.failNextWrite();

    await assert.rejects(
      donationNotificationModule.notifyOrganizerOfDonation({
        ...donationParams,
        throwOnFailure: true,
      }),
      /Notification persistence failed\./
    );

    assert.equal(postgrest.rows.length, 0);
    assert.equal(resendCalls.length, 0);
  });
});

test("a missing Resend key gives the Bachs retry an actionable error", async () => {
  await withFixture({ resendKey: false }, async ({
    donationNotificationModule,
    postgrest,
    resendCalls,
    resendConstructedWith,
  }) => {
    await assert.rejects(
      donationNotificationModule.notifyOrganizerOfDonation({
        ...donationParams,
        dedupeKey: "bachs-donation/donation-1/organizer",
        emailIdempotencyKey: "bachs-donation-organizer/donation-1",
        throwOnFailure: true,
      }),
      /RESEND_API_KEY is required to send notification emails\./
    );

    assert.equal(postgrest.rows.length, 1, "notification persistence succeeds before email setup is checked");
    assert.equal(resendCalls.length, 0);
    assert.equal(resendConstructedWith.length, 0, "Resend is not constructed with an absent key");
  });
});

test("the Bachs cron notification writer stays on the privileged server path", () => {
  const cronSource = fs.readFileSync(
    path.join(repoRoot, "app/api/cron/bachs-donations/route.ts"),
    "utf8"
  );
  const adminSource = fs.readFileSync(path.join(repoRoot, "lib/supabase-admin.ts"), "utf8");

  assert.match(cronSource, /createSupabaseAdmin/);
  assert.match(adminSource, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(adminSource, /SUPABASE_ANON_KEY/);
});

test("donation recovery helpers require the service-role client", () => {
  for (const helper of ["donations.ts", "receipt.ts", "certificate.ts"]) {
    const source = fs.readFileSync(path.join(repoRoot, "lib", helper), "utf8");
    assert.match(source, /createSupabaseAdmin/);
    assert.doesNotMatch(source, /NEXT_PUBLIC_SUPABASE_ANON_KEY|SUPABASE_SERVICE_ROLE_KEY\s*\|\|/);
  }
});
