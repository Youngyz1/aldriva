const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const actionSrc = read("lib/actions/rental-settings.ts");
const clientSrc = read("components/dashboard/rentals/RentalSettingsClient.tsx");
const en = JSON.parse(read("messages/en.json"));
const fr = JSON.parse(read("messages/fr.json"));

test("updateRentalSettings accepts only boolean allowPayAtPickup and writes rental_allow_pay_at_pickup", () => {
  // boolean-only guard
  assert.match(
    actionSrc,
    /if \(input\.allowPayAtPickup !== undefined\) \{[\s\S]*?if \(typeof input\.allowPayAtPickup === "boolean"\) \{[\s\S]*?updatePayload\.rental_allow_pay_at_pickup = input\.allowPayAtPickup;/
  );
  // ignores non-boolean (no coercion/else-to-false write)
  assert.match(actionSrc, /Any other value is ignored and the stored value is left unchanged/);
  // writes to the DB column in the same update payload flow
  assert.match(actionSrc, /updatePayload\.rental_allow_pay_at_pickup = input\.allowPayAtPickup/);
});

test("updateRentalSettings keeps allowPayAtPickup behind the permission check and returns the stored value", () => {
  // permission check happens before the update
  const verifyIdx = actionSrc.indexOf("await verifyAuth(organizerId, WRITE_ROLES)");
  const allowIdx = actionSrc.indexOf("input.allowPayAtPickup !== undefined");
  const updateIdx = actionSrc.indexOf(".from(\"businesses\")\n      .update(updatePayload)");
  assert.ok(verifyIdx > -1, "verifyAuth(WRITE_ROLES) must exist");
  assert.ok(allowIdx > verifyIdx, "allowPayAtPickup handling must come after permission check");
  assert.ok(updateIdx > allowIdx, "DB update must come after allowPayAtPickup handling");

  // select includes the column so the mapped return reads the real stored value
  assert.match(
    actionSrc,
    /rental_late_fee_per_day,\s*rental_allow_pay_at_pickup/
  );
  // mapped return reads the stored column (not a fixed default)
  assert.match(
    actionSrc,
    /allowPayAtPickup:\s*\(data as \{ rental_allow_pay_at_pickup\?: boolean \}\)\.rental_allow_pay_at_pickup === true/
  );
});

test("client shows the pay-at-pickup checkbox only for full_online and advance_online", () => {
  // conditional render gated on non-offline (full_online or advance_online)
  assert.match(
    clientSrc,
    /\{settings\.paymentPolicy !== "offline" && \([\s\S]*?id="allowPayAtPickup"[\s\S]*?type="checkbox"/
  );
  // the checkbox is bound to settings.allowPayAtPickup
  assert.match(clientSrc, /checked=\{settings\.allowPayAtPickup\}/);
  // spread pattern preserves other fields
  assert.match(
    clientSrc,
    /onChange=\{\(e\) =>\s*setSettings\(\{[\s\S]*?\.\.\.settings,[\s\S]*?allowPayAtPickup: e\.target\.checked,[\s\S]*?\}\)\s*\}/
  );
  // only shown for full_online/advance_online (not offline) - ensure it's not rendered unconditionally
  assert.doesNotMatch(
    clientSrc,
    /\{\/\* always show allowPayAtPickup \*\/\}[\s\S]*allowPayAtPickup/
  );
});

test("client sends allowPayAtPickup on save and keeps touch/accessibility affordances", () => {
  // submit sends the full settings object (which includes allowPayAtPickup)
  assert.match(clientSrc, /updateRentalSettings\(organizerId,\s*businessId,\s*settings\)/);
  // real label linked to the input
  assert.match(clientSrc, /htmlFor="allowPayAtPickup"/);
  assert.match(clientSrc, /id="allowPayAtPickup"/);
  // min-h-11 touch target
  assert.match(clientSrc, /min-h-11/);
  // helper line present
  assert.match(clientSrc, /Let customers choose to pay at pickup/);
  assert.match(clientSrc, /Customers can pay online now or at pickup\. Pickup bookings skip online payment\./);
});

test("EN and FR message keys exist in both message files", () => {
  assert.equal(en.Organizer.allowPayAtPickupLabel, "Let customers choose to pay at pickup");
  assert.equal(
    en.Organizer.allowPayAtPickupHelp,
    "Customers can pay online now or at pickup. Pickup bookings skip online payment."
  );
  assert.equal(fr.Organizer.allowPayAtPickupLabel, "Permettre aux clients de payer au retrait");
  assert.equal(
    fr.Organizer.allowPayAtPickupHelp,
    "Les clients peuvent payer en ligne maintenant ou au retrait. Les réservations avec paiement au retrait n\u2019ont pas de paiement en ligne."
  );
});
