const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "../..");
const checkout = fs.readFileSync(path.join(ROOT, "app/events/[slug]/TicketCheckout.tsx"), "utf8");
const enMessages = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/en.json"), "utf8"));
const frMessages = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/fr.json"), "utf8"));

test("ticket checkout never infers a tier from the first or primary ticket", () => {
  assert.doesNotMatch(checkout, /tickets\[0\]/);
  assert.doesNotMatch(checkout, /ticket_type_id\s*\|\|\s*primaryTicket/);
  assert.match(checkout, /const primaryTicket = tickets\.find\([\s\S]*?\) \|\| null/);
  assert.match(checkout, /ticketId: s\.ticket_type_id/);
  assert.match(checkout, /hasValidTicketTierSelection/);
  assert.match(checkout, /if \(!requireTicketTierSelection\(\)\) return/);
});

test("ticket-tier selection error is localized in English and French", () => {
  assert.match(enMessages.Events.ticketTierSelectionRequired, /ticket type and quantity/i);
  assert.match(frMessages.Events.ticketTierSelectionRequired, /type et une quantité/i);
});
