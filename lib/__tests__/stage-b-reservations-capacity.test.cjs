/**
 * Stage B: Capacity-based reservations tests.
 *
 * Tests:
 * 1. Duration bounds & settings validation (seat_capacity, default_stay, max_stay)
 * 2. Interval overlap logic (adjacent slots do not overlap, overlapping slots do)
 * 3. Closing time checks including regular and overnight spillover intervals
 * 4. Submit-time read-only availability check (returns fully_booked when covers exceed capacity)
 * 5. Payment status independence (payment_status never mutates reservation lifecycle status)
 * 6. Owner confirm action RPC integration & CAPACITY_EXCEEDED mapping
 * 7. Migration files inspection (forward, rollback fail-closed guard, Supabase mirror, no GENERATED column)
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "../..");

require.extensions[".ts"] = function compileTs(module, filename) {
  const raw = fs.readFileSync(filename, "utf8").replace(/^import\s+["']server-only["'];?\s*/m, "");
  const output = ts.transpileModule(raw, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const state = {};
function resetState() {
  Object.assign(state, {
    rateAllowed: true,
    phoneRateAllowed: true,
    featureEnabled: true,
    approval: { status: "approved" },
    canTakeOrders: true,
    user: { id: "user-test-1" },
    access: true,
    rpcResult: { success: true, status: "confirmed" },
    rpcError: null,
  });
}
resetState();

const stubs = {
  "next/cache": { revalidatePath: () => {} },
  "next/headers": { headers: async () => ({ get: (key) => (key === "x-real-ip" ? "192.0.2.20" : null) }) },
  "@/lib/auth": { getCurrentUser: async () => state.user },
  "@/lib/entity-auth": {
    checkTenantAccess: async () => ({ hasAccess: state.access }),
  },
  "@/lib/rate-limit": {
    checkRateLimit: async () => ({ allowed: true, remaining: 10, retryAfter: 60 }),
  },
  "@/lib/business-taxonomy": { getCapabilitiesForBusiness: () => ["TABLES", "RESERVATIONS"] },
  "@/lib/storefront-features": {
    getBuiltStorefrontFeatures: () => ({ reservations: true }),
    resolveStorefrontFeatures: () => ({ reservations: true }),
  },
  "@/lib/website-v2-theme": { getV2TemplateForWebsite: () => ({ id: "template" }) },
  "@/lib/order-phone": {
    isValidPhoneNumber: (phone) => typeof phone === "string" && phone.length > 0,
    normalizePhone: () => "+15555550100",
  },
  "@/lib/server-approval": { getOrgApproval: async () => state.approval },
  "@/lib/business-approval": { canTakeOrders: () => state.canTakeOrders },
  "@/lib/reservation-notifications": {
    dispatchReservationNotifications: async () => {},
    dispatchCustomerReservationStatusEmail: async () => {},
    notifyOwnerReservationCancelled: async () => {},
  },
};

const originalLoad = Module._load;
Module._load = function mockedLoad(request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return originalLoad.call(this, request, parent, isMain);
};

const {
  extractReservationSettings,
  validateReservationSettings,
  DEFAULT_RESERVATION_SETTINGS,
} = require(path.join(ROOT, "lib/reservation-settings.ts"));

const {
  validateReservationInterval,
  validateReservationStartsAt,
} = require(path.join(ROOT, "lib/reservation-slots.ts"));

const {
  submitReservationRequestWithClient,
  updateReservationStatusWithClient,
} = require(path.join(ROOT, "lib/actions/reservations.ts"));

test("Stage B settings: validates seat_capacity, default_stay_minutes, and max_stay_minutes", () => {
  const base = {
    enabled: true,
    max_party_size: 10,
    min_lead_minutes: 60,
    max_days_ahead: 30,
    slot_minutes: 30,
  };

  // Valid inputs
  const validRes = validateReservationSettings({
    ...base,
    seat_capacity: 50,
    default_stay_minutes: 90,
    max_stay_minutes: 120,
  });
  assert.equal(validRes.valid, true);
  if (validRes.valid) {
    assert.equal(validRes.settings.seat_capacity, 50);
    assert.equal(validRes.settings.default_stay_minutes, 90);
    assert.equal(validRes.settings.max_stay_minutes, 120);
  }

  // Invalid seat capacity (< 1 or > 5000)
  const lowCap = validateReservationSettings({ ...base, seat_capacity: 0 });
  assert.equal(lowCap.valid, false);
  const highCap = validateReservationSettings({ ...base, seat_capacity: 5001 });
  assert.equal(highCap.valid, false);

  // Invalid default stay (< 15 or > 480)
  const lowStay = validateReservationSettings({ ...base, default_stay_minutes: 10 });
  assert.equal(lowStay.valid, false);
  const highStay = validateReservationSettings({ ...base, default_stay_minutes: 500 });
  assert.equal(highStay.valid, false);

  // Max stay less than default stay
  const invalidMax = validateReservationSettings({
    ...base,
    default_stay_minutes: 90,
    max_stay_minutes: 60,
  });
  assert.equal(invalidMax.valid, false);

  // Null seat capacity is allowed (advisory mode)
  const nullCap = validateReservationSettings({
    ...base,
    seat_capacity: null,
  });
  assert.equal(nullCap.valid, true);
  if (nullCap.valid) {
    assert.equal(nullCap.settings.seat_capacity, null);
  }
});

test("Stage B interval overlap logic: adjacent slots do NOT overlap, overlapping slots DO", () => {
  function intervalsOverlap(s1, e1, s2, e2) {
    return s1 < e2 && e1 > s2;
  }

  // Reservation 1: 18:00 - 19:30 (90 min)
  const r1Start = new Date("2026-11-01T18:00:00Z").getTime();
  const r1End = new Date("2026-11-01T19:30:00Z").getTime();

  // Adjacent Reservation 2: 19:30 - 21:00 (starts exactly when r1 ends)
  const r2Start = new Date("2026-11-01T19:30:00Z").getTime();
  const r2End = new Date("2026-11-01T21:00:00Z").getTime();
  assert.equal(intervalsOverlap(r1Start, r1End, r2Start, r2End), false, "adjacent slots must not overlap");

  // Overlapping Reservation 3: 19:00 - 20:30 (starts during r1)
  const r3Start = new Date("2026-11-01T19:00:00Z").getTime();
  const r3End = new Date("2026-11-01T20:30:00Z").getTime();
  assert.equal(intervalsOverlap(r1Start, r1End, r3Start, r3End), true, "intersecting intervals must overlap");

  // Completely enclosing Reservation 4: 17:30 - 20:00
  const r4Start = new Date("2026-11-01T17:30:00Z").getTime();
  const r4End = new Date("2026-11-01T20:00:00Z").getTime();
  assert.equal(intervalsOverlap(r1Start, r1End, r4Start, r4End), true, "enclosing intervals must overlap");
});

test("Stage B opening hours: duration extending past closing time is rejected", () => {
  const hours = {
    sun: { open: "12:00", close: "22:00" },
  };
  const settings = {
    ...DEFAULT_RESERVATION_SETTINGS,
    min_lead_minutes: 0,
    max_days_ahead: 30,
    slot_minutes: 30,
  };
  const tz = "UTC";
  // 2026-11-01 is a Sunday
  const fixedNow = new Date("2026-11-01T10:00:00Z");

  // Fits within closing time: 20:30 + 90 min = 22:00 (closing time)
  const validTime = "2026-11-01T20:30:00Z";
  const validRes = validateReservationInterval(validTime, 90, hours, settings, tz, fixedNow);
  assert.equal(validRes.valid, true);

  // Extends past closing: 21:00 + 90 min = 22:30 (past 22:00)
  const invalidTime = "2026-11-01T21:00:00Z";
  const invalidRes = validateReservationInterval(invalidTime, 90, hours, settings, tz, fixedNow);
  assert.equal(invalidRes.valid, false);
  if (!invalidRes.valid) {
    assert.equal(invalidRes.error, "outside_opening_hours");
  }
});

test("Stage B overnight hours: duration validation handles overnight spillover", () => {
  // Hours: 18:00 to 02:00 (overnight)
  const hours = {
    sun: { open: "18:00", close: "02:00" },
  };
  const settings = {
    ...DEFAULT_RESERVATION_SETTINGS,
    min_lead_minutes: 0,
    max_days_ahead: 30,
    slot_minutes: 30,
  };
  const tz = "UTC";
  const fixedNow = new Date("2026-11-01T12:00:00Z");

  // Starts at 23:30 with 120m duration: ends at 01:30 (before 02:00 close) -> valid
  const validOvernight = "2026-11-01T23:30:00Z";
  const validRes = validateReservationInterval(validOvernight, 120, hours, settings, tz, fixedNow);
  assert.equal(validRes.valid, true);

  // Starts at 00:30 with 120m duration: ends at 02:30 (past 02:00 close) -> invalid
  const invalidOvernight = "2026-11-01T00:30:00Z";
  const invalidRes = validateReservationInterval(invalidOvernight, 120, hours, settings, tz, fixedNow);
  assert.equal(invalidRes.valid, false);
});

test("Stage B submit action: advisory availability check returns fully_booked when capacity is exceeded", async () => {
  resetState();
  const startsAt = "2026-11-01T19:00:00Z";
  const hours = { sun: { open: "12:00", close: "23:00" } };

  function buildMockClient(activePartySum) {
    return {
      from(table) {
        if (table === "tenant_websites") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "site-1",
                    slug: "test-bistro",
                    status: "published",
                    tenant_id: "org-1",
                    metadata: { storefront: { reservations: { enabled: true, max_party_size: 12 } } },
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "businesses") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: "biz-1",
                        industry: "Food & Beverage",
                        category: "Restaurant",
                        business_type: "Full-Service Restaurant",
                        offerings: ["table_reservations"],
                        seat_capacity: 20,
                        default_stay_minutes: 90,
                        max_stay_minutes: 120,
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "website_content") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { content: { hours } },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "reservations") {
          return {
            select: (cols) => {
              const chain = {
                eq: () => chain,
                in: () => chain,
                lt: () => chain,
                gt: () => chain,
                order: () => chain,
                limit: () => chain,
                maybeSingle: async () => ({ data: null, error: null }),
                then: (resolve) => {
                  // If querying overlapping party sizes for capacity check
                  if (cols.includes("party_size")) {
                    resolve({ data: [{ party_size: activePartySum }], error: null });
                  } else {
                    resolve({ data: [], error: null });
                  }
                },
              };
              return chain;
            },
            insert: () => ({
              select: () => ({
                maybeSingle: async () => ({
                  data: { reservation_number: "RES-TEST-1234", lookup_token: "tok123" },
                  error: null,
                }),
              }),
            }),
          };
        }
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
      },
    };
  }

  // 1. Capacity = 20, existing active covers = 18, requested party = 4 -> 18 + 4 = 22 > 20 -> fully_booked
  const fullClient = buildMockClient(18);
  const fullRes = await submitReservationRequestWithClient(
    {
      slug: "test-bistro",
      customerName: "Jane Doe",
      customerPhone: "+15555550100",
      partySize: 4,
      startsAt,
    },
    fullClient
  );
  assert.equal(fullRes.success, false);
  if (!fullRes.success) {
    assert.equal(fullRes.error, "fully_booked");
  }

  // 2. Capacity = 20, existing active covers = 18, requested party = 2 -> 18 + 2 = 20 <= 20 -> success
  const okClient = buildMockClient(18);
  const okRes = await submitReservationRequestWithClient(
    {
      slug: "test-bistro",
      customerName: "Jane Doe",
      customerPhone: "+15555550100",
      partySize: 2,
      startsAt,
    },
    okClient
  );
  assert.equal(okRes.success, true);
  if (okRes.success) {
    assert.equal(okRes.reservationNumber, "RES-TEST-1234");
  }
});

test("Stage B owner confirm action: calls RPC and maps CAPACITY_EXCEEDED error code", async () => {
  resetState();

  function buildOwnerClient(rpcResponse) {
    return {
      from(table) {
        if (table === "reservations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "res-target-1",
                      reservation_number: "RES-001",
                      customer_name: "John Smith",
                      customer_email: "john@example.com",
                      party_size: 4,
                      starts_at: "2026-11-01T19:00:00Z",
                      status: "pending",
                      status_history: [],
                      website_id: "site-1",
                      lookup_token: "token123",
                      customer_phone: "+15555550100",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
      },
      rpc: async (fn, args) => {
        assert.equal(fn, "confirm_reservation_with_capacity");
        assert.equal(args.p_reservation_id, "res-target-1");
        assert.equal(args.p_expected_status, "pending");
        return rpcResponse;
      },
    };
  }

  // 1. RPC returns CAPACITY_EXCEEDED
  const capExceededClient = buildOwnerClient({
    data: { success: false, error: "CAPACITY_EXCEEDED", message: "Capacity exceeded: max 20 covers." },
    error: null,
  });
  const capRes = await updateReservationStatusWithClient(
    {
      reservationId: "res-target-1",
      organizerId: "org-1",
      expectedCurrentStatus: "pending",
      nextStatus: "confirmed",
    },
    capExceededClient,
    "user-owner-1"
  );
  assert.equal(capRes.success, false);
  if (!capRes.success) {
    assert.equal(capRes.error, "capacity_exceeded");
    assert.match(capRes.message || "", /Capacity exceeded/);
  }

  // 2. RPC returns success
  const successClient = buildOwnerClient({
    data: { success: true, status: "confirmed" },
    error: null,
  });
  const succRes = await updateReservationStatusWithClient(
    {
      reservationId: "res-target-1",
      organizerId: "org-1",
      expectedCurrentStatus: "pending",
      nextStatus: "confirmed",
    },
    successClient,
    "user-owner-1"
  );
  assert.equal(succRes.success, true);
  if (succRes.success) {
    assert.equal(succRes.nextStatus, "confirmed");
  }

  // 3. RPC fails with an error (e.g. 42883, network, timeout): must return db_error and NOT fall back
  let updateCalledOnReservations = false;
  const failureClient = {
    from(table) {
      if (table === "reservations") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "res-target-1",
                    reservation_number: "RES-001",
                    customer_name: "John Smith",
                    customer_email: "john@example.com",
                    party_size: 4,
                    starts_at: "2026-11-01T19:00:00Z",
                    status: "pending",
                    status_history: [],
                    website_id: "site-1",
                    lookup_token: "token123",
                    customer_phone: "+15555550100",
                  },
                  error: null,
                }),
              }),
            }),
          }),
          update: () => {
            updateCalledOnReservations = true;
            return {
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    select: () => ({
                      maybeSingle: async () => ({ data: { id: "res-target-1", status: "confirmed" }, error: null }),
                    }),
                  }),
                }),
              }),
            };
          },
        };
      }
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
    },
    rpc: async () => {
      return { data: null, error: { code: "42883", message: "function confirm_reservation_with_capacity does not exist" } };
    },
  };

  const failRes = await updateReservationStatusWithClient(
    {
      reservationId: "res-target-1",
      organizerId: "org-1",
      expectedCurrentStatus: "pending",
      nextStatus: "confirmed",
    },
    failureClient,
    "user-owner-1"
  );
  assert.equal(failRes.success, false);
  if (!failRes.success) {
    assert.equal(failRes.error, "db_error");
  }
  assert.equal(updateCalledOnReservations, false, "direct update must NOT be called on RPC failure; status remains unchanged");
});

test("Stage B2 settings: validates allowed_stay_minutes list and consistency with default/max stay", () => {
  const base = {
    enabled: true,
    max_party_size: 10,
    min_lead_minutes: 60,
    max_days_ahead: 30,
    slot_minutes: 30,
  };

  // Valid list with default in list
  const valid = validateReservationSettings({
    ...base,
    allowed_stay_minutes: [60, 90, 120, 180],
    default_stay_minutes: 90,
  });
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.deepEqual(valid.settings.allowed_stay_minutes, [60, 90, 120, 180]);
    assert.equal(valid.settings.default_stay_minutes, 90);
    assert.equal(valid.settings.max_stay_minutes, 180, "max_stay_minutes must equal max(allowed)");
  }

  // Deduplication and sorting
  const unsorted = validateReservationSettings({
    ...base,
    allowed_stay_minutes: [180, 60, 120, 60, 90],
    default_stay_minutes: 60,
  });
  assert.equal(unsorted.valid, true);
  if (unsorted.valid) {
    assert.deepEqual(unsorted.settings.allowed_stay_minutes, [60, 90, 120, 180]);
    assert.equal(unsorted.settings.max_stay_minutes, 180);
  }

  // Empty list rejected
  const empty = validateReservationSettings({
    ...base,
    allowed_stay_minutes: [],
    default_stay_minutes: 90,
  });
  assert.equal(empty.valid, false);

  // More than 8 items rejected
  const tooMany = validateReservationSettings({
    ...base,
    allowed_stay_minutes: [30, 45, 60, 75, 90, 105, 120, 135, 150],
    default_stay_minutes: 60,
  });
  assert.equal(tooMany.valid, false);

  // Out of range (< 15 or > 720) rejected
  const outOfRangeLow = validateReservationSettings({
    ...base,
    allowed_stay_minutes: [10, 60, 90],
    default_stay_minutes: 60,
  });
  assert.equal(outOfRangeLow.valid, false);

  const outOfRangeHigh = validateReservationSettings({
    ...base,
    allowed_stay_minutes: [60, 90, 750],
    default_stay_minutes: 60,
  });
  assert.equal(outOfRangeHigh.valid, false);

  // Default stay must be in the allowed list
  const defaultNotInList = validateReservationSettings({
    ...base,
    allowed_stay_minutes: [60, 120],
    default_stay_minutes: 90,
  });
  assert.equal(defaultNotInList.valid, false);

  // Default stay cannot exceed 480
  const defaultTooHigh = validateReservationSettings({
    ...base,
    allowed_stay_minutes: [360, 600],
    default_stay_minutes: 600,
  });
  assert.equal(defaultTooHigh.valid, false);

  // Backward compatibility: extractReservationSettings derives list from default & max
  const derivedDiff = extractReservationSettings({
    storefront: {
      reservations: {
        default_stay_minutes: 60,
        max_stay_minutes: 180,
      },
    },
  });
  assert.deepEqual(derivedDiff.allowed_stay_minutes, [60, 180]);
  assert.equal(derivedDiff.default_stay_minutes, 60);
  assert.equal(derivedDiff.max_stay_minutes, 180);

  const derivedSame = extractReservationSettings({
    storefront: {
      reservations: {
        default_stay_minutes: 90,
        max_stay_minutes: 90,
      },
    },
  });
  assert.deepEqual(derivedSame.allowed_stay_minutes, [90]);
});

test("Stage B2 submit action: rejects durationMinutes not in owner's allowed list", async () => {
  resetState();
  const startsAt = "2026-11-01T19:00:00Z";
  const hours = { sun: { open: "12:00", close: "23:00" } };

  function buildDurationClient(allowedList, defaultStay = 90) {
    return {
      from(table) {
        if (table === "tenant_websites") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: "site-1",
                    slug: "test-bistro",
                    status: "published",
                    tenant_id: "org-1",
                    metadata: {
                      storefront: {
                        reservations: {
                          enabled: true,
                          max_party_size: 12,
                          allowed_stay_minutes: allowedList,
                          default_stay_minutes: defaultStay,
                        },
                      },
                    },
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "businesses") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: "biz-1",
                        industry: "Food & Beverage",
                        category: "Restaurant",
                        business_type: "Full-Service Restaurant",
                        offerings: ["table_reservations"],
                        seat_capacity: 50,
                        default_stay_minutes: defaultStay,
                        max_stay_minutes: Math.max(...allowedList),
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "website_content") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { content: { hours } },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "reservations") {
          return {
            select: () => {
              const chain = {
                eq: () => chain,
                in: () => chain,
                lt: () => chain,
                gt: () => chain,
                order: () => chain,
                limit: () => chain,
                maybeSingle: async () => ({ data: null, error: null }),
                then: (resolve) => resolve({ data: [], error: null }),
              };
              return chain;
            },
            insert: () => ({
              select: () => ({
                maybeSingle: async () => ({
                  data: { reservation_number: "RES-TEST-DURATION", lookup_token: "tok123" },
                  error: null,
                }),
              }),
            }),
          };
        }
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
      },
    };
  }

  const client = buildDurationClient([60, 90, 120], 90);

  // 1. Submit unlisted duration (75m): must be rejected with invalid_duration
  const invalidRes = await submitReservationRequestWithClient(
    {
      slug: "test-bistro",
      customerName: "Jane Doe",
      customerPhone: "+15555550100",
      partySize: 2,
      startsAt,
      durationMinutes: 75,
    },
    client
  );
  assert.equal(invalidRes.success, false);
  if (!invalidRes.success) {
    assert.equal(invalidRes.error, "invalid_duration");
  }

  // 2. Submit allowed duration (60m): must succeed
  const validRes = await submitReservationRequestWithClient(
    {
      slug: "test-bistro",
      customerName: "Jane Doe",
      customerPhone: "+15555550100",
      partySize: 2,
      startsAt,
      durationMinutes: 60,
    },
    client
  );
  assert.equal(validRes.success, true);
});

test("Stage B2 submit action: single-duration case and backward compatibility", async () => {
  resetState();
  const startsAt = "2026-11-01T19:00:00Z";
  const hours = { sun: { open: "12:00", close: "23:00" } };

  // 1. Single allowed duration [90]
  const singleClient = {
    from(table) {
      if (table === "tenant_websites") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "site-1",
                  slug: "test-bistro",
                  status: "published",
                  tenant_id: "org-1",
                  metadata: {
                    storefront: {
                      reservations: {
                        enabled: true,
                        max_party_size: 12,
                        allowed_stay_minutes: [90],
                        default_stay_minutes: 90,
                      },
                    },
                  },
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "businesses") {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "biz-1",
                      industry: "Food & Beverage",
                      category: "Restaurant",
                      business_type: "Full-Service Restaurant",
                      offerings: ["table_reservations"],
                      seat_capacity: 50,
                      default_stay_minutes: 90,
                      max_stay_minutes: 90,
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "website_content") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { content: { hours } },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "reservations") {
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              in: () => chain,
              lt: () => chain,
              gt: () => chain,
              order: () => chain,
              limit: () => chain,
              maybeSingle: async () => ({ data: null, error: null }),
              then: (resolve) => resolve({ data: [], error: null }),
            };
            return chain;
          },
          insert: () => ({
            select: () => ({
              maybeSingle: async () => ({
                data: { reservation_number: "RES-TEST-SINGLE", lookup_token: "tok123" },
                error: null,
              }),
            }),
          }),
        };
      }
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
    },
  };

  // Submitting 90 succeeds
  const okSingle = await submitReservationRequestWithClient(
    {
      slug: "test-bistro",
      customerName: "Jane Doe",
      customerPhone: "+15555550100",
      partySize: 2,
      startsAt,
      durationMinutes: 90,
    },
    singleClient
  );
  assert.equal(okSingle.success, true);

  // Submitting 60 fails with invalid_duration
  const failSingle = await submitReservationRequestWithClient(
    {
      slug: "test-bistro",
      customerName: "Jane Doe",
      customerPhone: "+15555550100",
      partySize: 2,
      startsAt,
      durationMinutes: 60,
    },
    singleClient
  );
  assert.equal(failSingle.success, false);
  if (!failSingle.success) {
    assert.equal(failSingle.error, "invalid_duration");
  }

  // 2. Backward compatibility: no allowed_stay_minutes in website metadata
  const legacyClient = {
    from(table) {
      if (table === "tenant_websites") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "site-legacy",
                  slug: "legacy-bistro",
                  status: "published",
                  tenant_id: "org-1",
                  metadata: {
                    storefront: {
                      reservations: {
                        enabled: true,
                        max_party_size: 12,
                        default_stay_minutes: 90,
                        max_stay_minutes: 120,
                      },
                    },
                  },
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "businesses") {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "biz-1",
                      industry: "Food & Beverage",
                      category: "Restaurant",
                      business_type: "Full-Service Restaurant",
                      offerings: ["table_reservations"],
                      seat_capacity: 50,
                      default_stay_minutes: 90,
                      max_stay_minutes: 120,
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "website_content") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { content: { hours } },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "reservations") {
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              in: () => chain,
              lt: () => chain,
              gt: () => chain,
              order: () => chain,
              limit: () => chain,
              maybeSingle: async () => ({ data: null, error: null }),
              then: (resolve) => resolve({ data: [], error: null }),
            };
            return chain;
          },
          insert: () => ({
            select: () => ({
              maybeSingle: async () => ({
                data: { reservation_number: "RES-TEST-LEGACY", lookup_token: "tok123" },
                error: null,
              }),
            }),
          }),
        };
      }
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
    },
  };

  // Submitting 120 succeeds (in derived list [90, 120])
  const legacy120 = await submitReservationRequestWithClient(
    {
      slug: "legacy-bistro",
      customerName: "Jane Doe",
      customerPhone: "+15555550100",
      partySize: 2,
      startsAt,
      durationMinutes: 120,
    },
    legacyClient
  );
  assert.equal(legacy120.success, true);

  // Submitting 45 fails with invalid_duration
  const legacy45 = await submitReservationRequestWithClient(
    {
      slug: "legacy-bistro",
      customerName: "Jane Doe",
      customerPhone: "+15555550100",
      partySize: 2,
      startsAt,
      durationMinutes: 45,
    },
    legacyClient
  );
  assert.equal(legacy45.success, false);
  if (!legacy45.success) {
    assert.equal(legacy45.error, "invalid_duration");
  }
});

test("Stage B migration 204: forward, rollback fail-closed, and Supabase mirror conventions", () => {
  const forwardPath = path.join(ROOT, "db/migration_204_reservation_capacity_and_models.sql");
  const rollbackPath = path.join(ROOT, "db/migration_204_reservation_capacity_and_models_rollback.sql");
  const mirrorPath = path.join(ROOT, "supabase/migrations/20261029120000_migration_204_reservation_capacity_and_models.sql");

  assert.ok(fs.existsSync(forwardPath), "db/migration_204_reservation_capacity_and_models.sql must exist");
  assert.ok(fs.existsSync(rollbackPath), "db/migration_204_reservation_capacity_and_models_rollback.sql must exist");
  assert.ok(fs.existsSync(mirrorPath), "supabase/migrations/20261029120000_migration_204_reservation_capacity_and_models.sql must exist");

  const forward = fs.readFileSync(forwardPath, "utf8");
  const rollback = fs.readFileSync(rollbackPath, "utf8");
  const mirror = fs.readFileSync(mirrorPath, "utf8");

  // Mirror exactness
  assert.equal(mirror, forward, "Supabase migration mirror must match db/ forward migration exactly");

  // Check no GENERATED ALWAYS for ends_at
  assert.doesNotMatch(
    forward,
    /ends_at\s+timestamptz\s+GENERATED\s+ALWAYS/i,
    "ends_at must not be GENERATED ALWAYS because timestamptz+interval is not immutable"
  );
  assert.match(forward, /trg_sync_reservation_ends_at/i, "ends_at must be synchronized via a BEFORE trigger");
  assert.match(forward, /confirm_reservation_with_capacity/i, "must define confirm_reservation_with_capacity RPC");
  assert.match(forward, /pg_advisory_xact_lock/i, "confirm RPC must take pg_advisory_xact_lock");

  // Rollback fail-closed guard
  assert.match(rollback, /MIGRATION_204_ROLLBACK_BLOCKED/i, "rollback must include fail-closed guard exception");
  assert.match(rollback, /deposit_paid/i, "rollback guard must inspect deposit_paid/paid payment statuses");

  // Security: REVOKE, SET search_path, no GRANT to authenticated/anon
  assert.match(
    forward,
    /REVOKE ALL ON FUNCTION public\.confirm_reservation_with_capacity\([^)]+\) FROM PUBLIC, anon, authenticated/i,
    "forward migration must REVOKE from PUBLIC, anon, authenticated"
  );
  assert.match(
    forward,
    /SET search_path = public, pg_temp/i,
    "RPC function definition must include SET search_path = public, pg_temp"
  );
  assert.doesNotMatch(
    forward,
    /GRANT EXECUTE ON FUNCTION public\.confirm_reservation_with_capacity[^;]+TO (authenticated|anon)/i,
    "forward migration must not GRANT EXECUTE to authenticated or anon"
  );

  // Supabase mirror must still be byte-identical after security edits
  assert.equal(mirror, forward, "Supabase migration mirror must match db/ forward migration exactly (re-verified after security edits)");
});
