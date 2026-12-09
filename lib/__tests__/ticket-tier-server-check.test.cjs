const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";
process.env.STRIPE_SECRET_KEY ??= "sk_test_ticket_tier_server_check";
globalThis.crypto ??= require("node:crypto").webcrypto;

const ROOT = path.resolve(__dirname, "../..");
const clientTierSelectionPromise = import("../seat-ticket-tier-selection.mjs");
const originalResolveFilename = Module._resolveFilename;

require.extensions[".ts"] = function compileTs(module, filename) {
  const source = require("node:fs").readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

Module._resolveFilename = function resolveAliases(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(
      this,
      path.join(ROOT, request.slice(2)),
      parent,
      isMain,
      options
    );
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

function makeQuery(fixture, table) {
  const filters = {};
  const inFilters = {};
  const rows = () => (fixture[table] ?? []).filter((row) =>
    Object.entries(filters).every(([key, value]) => row[key] === value) &&
    Object.entries(inFilters).every(([key, values]) => values.includes(row[key]))
  );
  const query = {
    select() { return query; },
    eq(key, value) { filters[key] = value; return query; },
    in(key, values) { inFilters[key] = values; return query; },
    insert(values) {
      fixture.writes ??= [];
      fixture.writes.push({ table, kind: "insert", values });
      return Promise.resolve({ data: null, error: null });
    },
    update(values) {
      fixture.writes ??= [];
      fixture.writes.push({ table, kind: "update", values });
      return query;
    },
    maybeSingle() { return Promise.resolve({ data: rows()[0] ?? null, error: null }); },
    then(resolve, reject) {
      return Promise.resolve({ data: rows(), error: null }).then(resolve, reject);
    },
  };
  return query;
}

function makeAdmin(fixture) {
  return { from: (table) => makeQuery(fixture, table) };
}

function makeTier(id, name, price, eventId = "event-1") {
  return { id, event_id: eventId, name, price, quantity: null };
}

function makeSeat(overrides = {}) {
  return {
    id: "seat-1",
    event_id: "event-1",
    section: "Open",
    row_label: "A",
    seat_number: 1,
    status: "available",
    reserved_until: null,
    price_override: null,
    ticket_id: null,
    ticket_type_id: null,
    assigned_invitation_id: null,
    ...overrides,
  };
}

function makeFixture({
  tiers = [makeTier("basic", "Basic", 10), makeTier("vip", "VIP", 20)],
  seats = [],
  sections = [],
} = {}) {
  return {
    events: [{
      id: "event-1",
      title: "Test Event",
      slug: "test-event",
      status: "approved",
      kind: "ticketed",
      deleted_at: null,
    }],
    tickets: tiers,
    ticket_orders: [],
    seats,
    venue_layouts: [{ event_id: "event-1", sections }],
  };
}

const { resolveTicketCheckoutPricing } = require("../ticket-pricing.ts");
const { resolveSeatTicketTierId, resolveEffectiveSeatPrice } = require("../seating.ts");
const { TICKET_CHECKOUT_ERROR_KEYS, getTicketCheckoutErrorKey } = require("../ticket-checkout-errors.ts");
const enMessages = require("../../messages/en.json");
const frMessages = require("../../messages/fr.json");

let activeRouteFixture;
const stripeCalls = [];
class MockStripe {
  constructor() {
    this.paymentIntents = {
      create: async (params, options) => {
        stripeCalls.push({ params, options });
        return { id: "pi_test", client_secret: "pi_test_secret" };
      },
    };
  }
}

const originalLoad = Module._load;
Module._load = function loadRouteMocks(request, parent, isMain) {
  if (request === "server-only") return {};
  if (request === "next/server") {
    return {
      NextResponse: {
        json(body, init = {}) {
          return { body, status: init.status ?? 200 };
        },
      },
    };
  }
  if (request === "stripe") return MockStripe;
  if (request === "@/lib/rate-limit") return { enforceRateLimit: async () => null };
  if (request === "@supabase/supabase-js") {
    return { createClient: () => ({ from: (table) => makeQuery(activeRouteFixture, table) }) };
  }
  if (request === "@/lib/site-url") return { getSiteUrl: () => "https://tickets.test" };
  if (request === "@/lib/cryptoPayment") {
    return {
      tagCryptoOrderId: (kind, id) => `${kind}:${id}`,
      getNowPaymentsConfig: () => ({ apiKey: "test-key", baseUrl: "https://nowpayments.test" }),
    };
  }
  if (request === "@/lib/supabase-admin") {
    return { createSupabaseAdmin: () => makeAdmin(activeRouteFixture) };
  }
  if (request === "@/lib/supabase-server") {
    return { createSupabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const { POST } = require("../../app/api/create-payment-intent/route.ts");
const { POST: createCryptoPayment } = require("../../app/api/crypto/create-payment/route.ts");
const { POST: createCheckout } = require("../../app/api/checkout/route.ts");
Module._load = originalLoad;

async function createPaymentIntent(body, fixture) {
  activeRouteFixture = fixture;
  stripeCalls.length = 0;
  const response = await POST({ json: async () => body });
  return { response, calls: [...stripeCalls] };
}

async function resolvePricing(fixture, options) {
  return resolveTicketCheckoutPricing(makeAdmin(fixture), {
    eventId: "event-1",
    quantity: 1,
    ...options,
  });
}

async function callRoute(route, body, fixture) {
  activeRouteFixture = fixture;
  return route({ json: async () => body });
}

test("Stripe seated checkout rejects a seat from another event before PaymentIntent creation", async () => {
  const fixture = makeFixture({ seats: [makeSeat({ event_id: "event-2" })] });
  const { response, calls } = await createPaymentIntent({
    eventId: "event-1",
    seats: [{ id: "seat-1", ticketId: "basic" }],
  }, fixture);

  assert.equal(response.status, 404);
  assert.equal(response.body.code, "SEAT_NOT_IN_EVENT");
  assert.equal(calls.length, 0);
});

test("Stripe seated checkout rejects a tier id that belongs to another event", async () => {
  const fixture = makeFixture({
    seats: [makeSeat({ ticket_type_id: "foreign-tier" })],
  });
  const { response, calls } = await createPaymentIntent({
    eventId: "event-1",
    seats: [{ id: "seat-1", ticketId: "foreign-tier" }],
  }, fixture);

  assert.equal(response.status, 422);
  assert.equal(response.body.code, "SEAT_TIER_NOT_IN_EVENT");
  assert.equal(calls.length, 0);
});

test("Stripe seated checkout rejects either client tier on an untyped multi-tier seat", async (t) => {
  for (const ticketId of ["basic", "vip"]) {
    await t.test(`rejects client tier ${ticketId}`, async () => {
      const fixture = makeFixture({ seats: [makeSeat()] });
      const { response, calls } = await createPaymentIntent({
        eventId: "event-1",
        seats: [{ id: "seat-1", ticketId }],
      }, fixture);

      assert.equal(response.status, 422);
      assert.equal(response.body.code, "SEAT_TIER_UNRESOLVED");
      assert.equal(calls.length, 0);
    });
  }
});

test("Stripe seated checkout accepts the sole event tier and writes it to seats_json", async () => {
  const fixture = makeFixture({
    tiers: [makeTier("only", "Only Tier", 15)],
    seats: [makeSeat()],
  });
  const { response, calls } = await createPaymentIntent({
    eventId: "event-1",
    seats: [{ id: "seat-1", ticketId: "only" }],
  }, fixture);

  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].params.metadata.seats_json), [{
    seat_id: "seat-1",
    ticket_id: "only",
    seat_label: "Open, Row A, Seat 1",
  }]);
});

test("Stripe seated checkout preserves database-tier and section-tier seat bindings", async () => {
  const fixture = makeFixture({
    seats: [
      makeSeat({ id: "seat-vip", section: "VIP", ticket_type_id: "vip" }),
      makeSeat({ id: "seat-basic", section: "Balcony" }),
    ],
    sections: [
      { name: "VIP", ticket_type_id: "basic" },
      { name: "Balcony", ticket_type_id: "basic" },
    ],
  });
  const { response, calls } = await createPaymentIntent({
    eventId: "event-1",
    seats: [
      { id: "seat-vip", ticketId: "vip" },
      { id: "seat-basic", ticketId: "basic" },
    ],
  }, fixture);

  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(
    JSON.parse(calls[0].params.metadata.seats_json).map((seat) => seat.ticket_id),
    ["vip", "basic"]
  );
  assert.equal(calls[0].params.amount, 3000);
});

test("Stripe seated checkout rejects a client tier that conflicts with the database tier", async () => {
  const fixture = makeFixture({ seats: [makeSeat({ ticket_type_id: "vip" })] });
  const { response, calls } = await createPaymentIntent({
    eventId: "event-1",
    seats: [{ id: "seat-1", ticketId: "basic" }],
  }, fixture);

  assert.equal(response.status, 409);
  assert.equal(response.body.code, "SEAT_TIER_MISMATCH");
  assert.equal(calls.length, 0);
});

test("Stripe non-seated checkout retains its existing tier, quantity, and PaymentIntent parameters", async () => {
  const fixture = makeFixture();
  const { response, calls } = await createPaymentIntent({
    eventId: "event-1",
    ticketId: "basic",
    quantity: 2,
  }, fixture);

  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.amount, 2000);
  assert.equal(calls[0].params.metadata.ticket_id, "basic");
  assert.equal(calls[0].params.metadata.quantity, "2");
  assert.equal(calls[0].params.metadata.seats_json, undefined);
  assert.deepEqual(Object.keys(calls[0].params).sort(), [
    "amount", "automatic_payment_methods", "currency", "metadata", "receipt_email",
  ]);
});

test("shared pricing rejects foreign and ambiguous seat tiers instead of using the top-level tier", async (t) => {
  await t.test("rejects a seat owned by another event", async () => {
    const fixture = makeFixture({ seats: [makeSeat({ event_id: "event-2" })] });
    const result = await resolvePricing(fixture, { ticketId: "basic", seatId: "seat-1" });
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.equal(result.code, "SEAT_NOT_IN_EVENT");
  });

  await t.test("rejects a database tier that is not in the event tier list", async () => {
    const fixture = makeFixture({
      seats: [makeSeat({ ticket_type_id: "foreign-tier" })],
    });
    const result = await resolvePricing(fixture, { ticketId: "basic", seatId: "seat-1" });
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.equal(result.code, "SEAT_TIER_NOT_IN_EVENT");
  });

  for (const ticketId of ["basic", "vip"]) {
    await t.test(`rejects an untyped seat despite top-level ${ticketId}`, async () => {
      const fixture = makeFixture({ seats: [makeSeat()] });
      const result = await resolvePricing(fixture, { ticketId, seatId: "seat-1" });
      assert.equal(result.ok, false);
      assert.equal(result.status, 400);
      assert.equal(result.code, "SEAT_TIER_UNRESOLVED");
    });
  }
});

test("shared pricing accepts a sole, database, or section tier and keeps non-seated pricing", async (t) => {
  await t.test("accepts the sole tier for an untyped seat", async () => {
    const fixture = makeFixture({
      tiers: [makeTier("only", "Only Tier", 15)],
      seats: [makeSeat()],
    });
    const result = await resolvePricing(fixture, { ticketId: "only", seatId: "seat-1" });
    assert.equal(result.ok, true);
    assert.equal(result.unitPrice, 15);
  });

  await t.test("keeps a database typed seat on its tier", async () => {
    const fixture = makeFixture({ seats: [makeSeat({ ticket_type_id: "vip" })] });
    const result = await resolvePricing(fixture, { ticketId: "vip", seatId: "seat-1" });
    assert.equal(result.ok, true);
    assert.equal(result.unitPrice, 20);
  });

  await t.test("keeps a legacy ticket_id seat on its tier and price", async () => {
    const fixture = makeFixture({ seats: [makeSeat({ ticket_id: "vip" })] });
    const result = await resolvePricing(fixture, { ticketId: "vip", seatId: "seat-1" });
    assert.equal(result.ok, true);
    assert.equal(result.unitPrice, 20);
    assert.equal(resolveEffectiveSeatPrice(
      { ticket_id: "vip", section: "Open" },
      [],
      [makeTier("basic", "Basic", 10), makeTier("vip", "VIP", 20)]
    ), 20);
  });

  await t.test("keeps a section typed seat on its tier", async () => {
    const fixture = makeFixture({
      seats: [makeSeat({ section: "Balcony" })],
      sections: [{ name: "Balcony", ticket_type_id: "basic" }],
    });
    const result = await resolvePricing(fixture, { ticketId: "basic", seatId: "seat-1" });
    assert.equal(result.ok, true);
    assert.equal(result.unitPrice, 10);
  });

  await t.test("keeps non-seated checkout unchanged", async () => {
    const fixture = makeFixture();
    const result = await resolvePricing(fixture, { ticketId: "basic", quantity: 2 });
    assert.equal(result.ok, true);
    assert.equal(result.unitPrice, 10);
    assert.equal(result.totalCents, 2000);
  });
});

test("seat tier resolver uses the seat, then its section, then the sole event tier", () => {
  const tiers = [makeTier("basic", "Basic", 10), makeTier("vip", "VIP", 20)];
  const sections = [{ name: "VIP", ticket_type_id: "basic" }];
  assert.equal(resolveSeatTicketTierId({
    event_id: "event-1", ticket_id: "vip", section: "VIP",
  }, "event-1", sections, tiers), "vip");
  assert.equal(resolveSeatTicketTierId({
    event_id: "event-1", section: "VIP",
  }, "event-1", sections, tiers), "basic");
  assert.equal(resolveSeatTicketTierId({
    event_id: "event-1", section: "Open",
  }, "event-1", [], [makeTier("only", "Only", 15)]), "only");
  assert.equal(resolveSeatTicketTierId({
    event_id: "event-1", section: "Open",
  }, "event-1", [], tiers), null);
  assert.equal(resolveSeatTicketTierId({
    event_id: "event-2", ticket_id: "vip",
  }, "event-1", sections, tiers), null);
});

test("client and server seat tier resolvers agree for legacy and fallback cases", async () => {
  const { resolveSeatTicketTierSelection } = await clientTierSelectionPromise;
  const twoTiers = [makeTier("basic", "Basic", 10), makeTier("vip", "VIP", 20)];
  const fixtures = [
    {
      name: "legacy ticket_id only",
      seat: { ticket_type_id: null, ticket_id: "vip", section: "A" },
      sections: [{ name: "A", ticket_type_id: "basic" }],
      tiers: twoTiers,
      expected: "vip",
    },
    {
      name: "invalid seat tier falls back to valid section tier",
      seat: { ticket_type_id: "foreign", ticket_id: null, section: "A" },
      sections: [{ name: "A", ticket_type_id: "vip" }],
      tiers: twoTiers,
      expected: "vip",
    },
    {
      name: "valid legacy ticket_id follows an invalid ticket_type_id",
      seat: { ticket_type_id: "foreign", ticket_id: "vip", section: "A" },
      sections: [{ name: "A", ticket_type_id: "basic" }],
      tiers: twoTiers,
      expected: "vip",
    },
    {
      name: "untyped seat uses only event tier",
      seat: { ticket_type_id: null, ticket_id: null, section: "A" },
      sections: [{ name: "A" }],
      tiers: [makeTier("only", "Only", 15)],
      expected: "only",
    },
    {
      name: "untyped seat with multiple event tiers is unresolved",
      seat: { ticket_type_id: null, ticket_id: null, section: "A" },
      sections: [{ name: "A" }],
      tiers: twoTiers,
      expected: null,
    },
  ];

  for (const fixture of fixtures) {
    const client = resolveSeatTicketTierSelection(
      [{ id: "seat-1", event_id: "event-1", ...fixture.seat }],
      fixture.sections,
      fixture.tiers
    );
    const server = resolveSeatTicketTierId(
      { id: "seat-1", event_id: "event-1", ...fixture.seat },
      "event-1",
      fixture.sections,
      fixture.tiers
    );

    assert.equal(client.seats[0].ticket_type_id, fixture.expected, fixture.name);
    assert.equal(server, fixture.expected, fixture.name);
    assert.equal(client.seats[0].ticket_type_id, server, fixture.name);
    if (fixture.name === "valid legacy ticket_id follows an invalid ticket_type_id") {
      assert.equal(
        resolveEffectiveSeatPrice(fixture.seat, fixture.sections, fixture.tiers, 0),
        20
      );
    }
  }
});

test("client seat loading keeps the legacy ticket_id for the shared resolver", () => {
  const clientSource = fs.readFileSync(path.join(ROOT, "app/events/[slug]/TicketCheckout.tsx"), "utf8");
  const seatsRouteSource = fs.readFileSync(path.join(ROOT, "app/api/seats/route.ts"), "utf8");
  assert.match(clientSource, /resolveSeatTicketTierSelection\(/);
  assert.equal((clientSource.match(/ticketId: s\.ticket_type_id/g) || []).length, 2);
  assert.match(seatsRouteSource, /price_override, ticket_id, ticket_type_id/);
  assert.match(seatsRouteSource, /ticket_id:\s*normalized\.ticket_id/);
});

test("checkout maps known server error codes through localized string props", () => {
  const clientSource = fs.readFileSync(path.join(ROOT, "app/events/[slug]/TicketCheckout.tsx"), "utf8");
  const pageSource = fs.readFileSync(path.join(ROOT, "app/events/[slug]/page.tsx"), "utf8");
  for (const code of Object.keys(TICKET_CHECKOUT_ERROR_KEYS)) {
    assert.match(clientSource, new RegExp(`"${code}"`));
    assert.match(pageSource, new RegExp(`${code}: eventsT\\("ticketCheckoutErrors\\.`));
  }
  const stripeHandler = clientSource.slice(
    clientSource.indexOf("async function preparePayment("),
    clientSource.indexOf("async function handleCryptoTicketPurchase(")
  );
  const cryptoHandler = clientSource.slice(
    clientSource.indexOf("async function handleCryptoTicketPurchase("),
    clientSource.indexOf("function goToReview()")
  );
  const freeHandler = clientSource.slice(
    clientSource.indexOf("async function handleFreeTicket()"),
    clientSource.indexOf("// ─── Step indicator")
  );
  for (const handler of [stripeHandler, cryptoHandler, freeHandler]) {
    assert.match(handler, /ticketCheckoutErrorMessage\(data, ticketCheckoutErrorMessages\)/);
  }
  assert.doesNotMatch(clientSource, /alert\(|data\.error\s*\|\|/);
});

test("free checkout restores success for an OK response without a URL", () => {
  const source = fs.readFileSync(path.join(ROOT, "app/events/[slug]/TicketCheckout.tsx"), "utf8");
  const start = source.indexOf("async function handleFreeTicket()");
  const end = source.indexOf("// ─── Step indicator", start);
  const handler = source.slice(start, end);
  const notOkIndex = handler.indexOf("if (!res.ok)");
  const mappedErrorIndex = handler.indexOf("ticketCheckoutErrorMessage(data, ticketCheckoutErrorMessages)");
  const urlIndex = handler.indexOf("if (data.url)");
  const redirectIndex = handler.indexOf("window.location.href = data.url");
  const successIndex = handler.indexOf("setPaid(true)");

  assert.ok(start >= 0 && end > start);
  assert.ok(notOkIndex >= 0 && mappedErrorIndex > notOkIndex);
  assert.ok(urlIndex > mappedErrorIndex && redirectIndex > urlIndex);
  assert.ok(successIndex > redirectIndex);
});

test("merged client requires a resolved tier before payment handlers proceed", () => {
  const source = fs.readFileSync(path.join(ROOT, "app/events/[slug]/TicketCheckout.tsx"), "utf8");
  assert.match(source, /function hasValidTicketTierSelection\(\)/);
  assert.match(source, /function requireTicketTierSelection\(\)/);
  assert.ok((source.match(/if \(!requireTicketTierSelection\(\)\)/g) || []).length >= 4);
});

test("Stripe checkout accepts a legacy ticket_id seat at that tier's price", async () => {
  const fixture = makeFixture({ seats: [makeSeat({ ticket_id: "vip" })] });
  const { response, calls } = await createPaymentIntent({
    eventId: "event-1",
    seats: [{ id: "seat-1", ticketId: "vip" }],
  }, fixture);

  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.amount, 2000);
  assert.equal(JSON.parse(calls[0].params.metadata.seats_json)[0].ticket_id, "vip");
});

test("mixed-tier crypto cart without seats does not hit the seat-tier mismatch guard", async () => {
  const fixture = makeFixture();
  const originalFetch = global.fetch;
  let invoiceBody;
  global.fetch = async (_url, init) => {
    invoiceBody = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({ id: "crypto-payment-1", invoice_url: "https://nowpayments.test/invoice" }),
    };
  };

  try {
    const response = await callRoute(createCryptoPayment, {
      type: "ticket",
      eventId: "event-1",
      amount: 1,
      ticketId: "basic",
      quantity: 3,
      items: [
        { ticketId: "basic", quantity: 2 },
        { ticketId: "vip", quantity: 1 },
      ],
      currency: "usd",
    }, fixture);

    assert.equal(response.status, 200);
    assert.equal(typeof invoiceBody.order_id, "string");
    assert.equal(response.body.paymentUrl, "https://nowpayments.test/invoice");
  } finally {
    global.fetch = originalFetch;
  }
});

test("free checkout accepts a legacy ticket_id seat and reaches the free-order path", async () => {
  const fixture = makeFixture({
    tiers: [makeTier("legacy-free", "Free", 0)],
    seats: [makeSeat({ ticket_id: "legacy-free" })],
  });
  const response = await callRoute(createCheckout, {
    eventId: "event-1",
    ticketId: "legacy-free",
    seatId: "seat-1",
    quantity: 1,
    checkoutAttemptId: "free-seat-test",
  }, fixture);

  assert.equal(response.status, 200);
  assert.match(response.body.url, /free=true/);
  const orderInsert = fixture.writes.find((write) => write.table === "ticket_orders" && write.kind === "insert");
  assert.equal(orderInsert.values.payment_method, "free");
  assert.equal(orderInsert.values.total_amount, 0);
  assert.equal(orderInsert.values.ticket_id, "legacy-free");
});

test("free and crypto routes refuse multi-seat selections they cannot price per seat", async () => {
  const fixture = makeFixture({
    seats: [
      makeSeat({ id: "seat-1", ticket_type_id: "basic", price_override: 10 }),
      makeSeat({ id: "seat-2", section: "VIP", ticket_type_id: "vip", price_override: 20 }),
    ],
  });
  const seats = [
    { id: "seat-1", ticketId: "basic", price: 10 },
    { id: "seat-2", ticketId: "vip", price: 20 },
  ];

  const freeResponse = await callRoute(createCheckout, {
    eventId: "event-1",
    ticketId: "basic",
    seatId: "seat-1",
    seats,
    quantity: 2,
  }, fixture);
  assert.equal(freeResponse.status, 409);
  assert.equal(freeResponse.body.code, "MULTI_SEAT_CHECKOUT_UNSUPPORTED");

  const originalFetch = global.fetch;
  let invoiceCalls = 0;
  global.fetch = async () => {
    invoiceCalls += 1;
    return { ok: true, json: async () => ({ id: "unused", invoice_url: "https://nowpayments.test/invoice" }) };
  };
  try {
    const cryptoResponse = await callRoute(createCryptoPayment, {
      type: "ticket",
      eventId: "event-1",
      amount: 30,
      ticketId: "basic",
      seatId: "seat-1",
      seats,
      quantity: 2,
      currency: "usd",
    }, fixture);
    assert.equal(cryptoResponse.status, 409);
    assert.equal(cryptoResponse.body.code, "MULTI_SEAT_CHECKOUT_UNSUPPORTED");
    assert.equal(invoiceCalls, 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test("every new ticket tier error has customer-readable EN and FR copy", () => {
  const readPath = (root, dottedPath) => dottedPath.split(".").reduce((value, key) => value?.[key], root);
  for (const [code, key] of Object.entries(TICKET_CHECKOUT_ERROR_KEYS)) {
    assert.equal(getTicketCheckoutErrorKey(code), key);
    for (const messages of [enMessages, frMessages]) {
      const message = readPath(messages.Events, key);
      assert.equal(typeof message, "string", `${code} is missing a localized message`);
      assert.ok(message.length > 0);
      assert.notEqual(message, code);
    }
  }
});
