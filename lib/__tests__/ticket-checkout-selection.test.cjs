const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "../..");
const checkout = fs.readFileSync(path.join(ROOT, "app/events/[slug]/TicketCheckout.tsx"), "utf8");
const enMessages = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/en.json"), "utf8"));
const frMessages = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/fr.json"), "utf8"));

const tierSelectionPromise = import("../seat-ticket-tier-selection.mjs");

test("ticket checkout never infers a tier from the first or primary ticket", () => {
  assert.doesNotMatch(checkout, /tickets\[0\]/);
  assert.doesNotMatch(checkout, /ticket_type_id\s*\|\|\s*primaryTicket/);
  assert.match(checkout, /resolveSeatTicketTierSelection\(\s*selectedSeats,\s*venueLayout\?\.sections \?\? \[\],\s*tickets/);
  assert.match(checkout, /setSelectedSeats\(resolved\.seats\)/);
  assert.match(checkout, /for \(const s of resolved\.seats\)/);
  assert.match(checkout, /const primaryTicket = tickets\.find\([\s\S]*?\) \|\| null/);
  assert.equal((checkout.match(/ticketId: s\.ticket_type_id/g) || []).length, 2);
  assert.match(checkout, /hasValidTicketTierSelection/);
  assert.match(checkout, /if \(!requireTicketTierSelection\(\)\) return/);
});

test("seat's matching event tier takes precedence over its section tier", async () => {
  const { resolveSeatTicketTierSelection } = await tierSelectionPromise;
  const result = resolveSeatTicketTierSelection(
    [{ id: "seat-1", section: "A", ticket_type_id: "tier-1" }],
    [{ name: "A", ticket_type_id: "tier-2" }],
    [{ id: "tier-1" }, { id: "tier-2" }]
  );
  assert.equal(result.seats[0].ticket_type_id, "tier-1");
  assert.equal(result.canCheckout, true);
});

test("seat falls back to its section's matching event tier", async () => {
  const { resolveSeatTicketTierSelection } = await tierSelectionPromise;
  const result = resolveSeatTicketTierSelection(
    [{ id: "seat-1", section: "A", ticket_type_id: "tier-not-in-event" }],
    [{ name: "A", ticket_type_id: "tier-2" }],
    [{ id: "tier-1" }, { id: "tier-2" }]
  );
  assert.equal(result.seats[0].ticket_type_id, "tier-2");
  assert.equal(result.canCheckout, true);
});

test("untyped seat uses the event's only valid tier", async () => {
  const { resolveSeatTicketTierSelection } = await tierSelectionPromise;
  const result = resolveSeatTicketTierSelection(
    [{ id: "seat-1", section: "A", ticket_type_id: null }],
    [{ name: "A" }],
    [{ id: "tier-only" }]
  );
  assert.equal(result.seats[0].ticket_type_id, "tier-only");
  assert.equal(result.canCheckout, true);
});

test("untyped seat stays blocked when several event tiers are valid", async () => {
  const { resolveSeatTicketTierSelection } = await tierSelectionPromise;
  const result = resolveSeatTicketTierSelection(
    [{ id: "seat-1", section: "A", ticket_type_id: null }],
    [{ name: "A" }],
    [{ id: "tier-1" }, { id: "tier-2" }]
  );
  assert.equal(result.seats[0].ticket_type_id, null);
  assert.equal(result.canCheckout, false);
});

test("mixed selected seats resolve each tier independently", async () => {
  const { resolveSeatTicketTierSelection } = await tierSelectionPromise;
  const result = resolveSeatTicketTierSelection(
    [
      { id: "seat-1", section: "A", ticket_type_id: "tier-1" },
      { id: "seat-2", section: "B", ticket_type_id: null },
    ],
    [{ name: "A", ticket_type_id: "tier-2" }, { name: "B", ticket_type_id: "tier-2" }],
    [{ id: "tier-1" }, { id: "tier-2" }]
  );
  assert.deepEqual(result.seats.map((seat) => seat.ticket_type_id), ["tier-1", "tier-2"]);
  assert.equal(result.canCheckout, true);
});

test("ticket-tier selection error is localized in English and French", () => {
  assert.match(enMessages.Events.ticketTierSelectionRequired, /ticket type and quantity/i);
  assert.match(frMessages.Events.ticketTierSelectionRequired, /type et une quantité/i);
});
