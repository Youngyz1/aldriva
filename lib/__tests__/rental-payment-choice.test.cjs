/**
 * lib/__tests__/rental-payment-choice.test.cjs
 *
 * Source-assertion tests for the storefront pay-at-pickup choice (no DB, no TS runtime).
 * Verifies the pure rule module, server-side wiring, and booking form markers.
 */

const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("rental payment choice (source assertions)", () => {
  test("pure rule module exists with expected exports and rules", () => {
    const src = read("lib/rental/payment-choice.ts");
    assert.ok(src.includes('export type PaymentChoice = "online" | "pickup"'), "PaymentChoice type");
    assert.ok(src.includes("export function parsePaymentChoice"), "parsePaymentChoice export");
    assert.ok(src.includes("export function offersPaymentChoice"), "offersPaymentChoice export");
    assert.ok(src.includes("export function engineChoice"), "engineChoice export");

    // parsePaymentChoice only accepts the two literals
    assert.ok(src.includes('if (v === "online" || v === "pickup") return v;'), "parse accepts only online|pickup");
    assert.ok(src.includes("return null;"), "parse rejects anything else");

    // offersPaymentChoice rule
    assert.ok(src.includes("s.allowPayAtPickup === true"), "requires allowPayAtPickup true");
    assert.ok(src.includes('s.paymentPolicy === "full_online" || s.paymentPolicy === "advance_online"'), "requires online policy");

    // engineChoice rule
    assert.ok(
      src.includes('if (choice === "pickup" && offersPaymentChoice(s)) return "pickup";'),
      "engineChoice returns pickup only when choice is pickup and offered"
    );
    assert.ok(
      /engineChoice[\s\S]*return null;/.test(src),
      "engineChoice returns null otherwise"
    );
  });

  test("rental-settings.ts reads allowPayAtPickup (default false) and writes it only for boolean input", () => {
    const src = read("lib/actions/rental-settings.ts");
    assert.ok(src.includes("allowPayAtPickup: boolean;"), "type includes allowPayAtPickup");
    assert.ok(src.includes("allowPayAtPickup: false,"), "default is false");
    assert.ok(src.includes("rental_allow_pay_at_pickup"), "selects rental_allow_pay_at_pickup column");
    assert.ok(
      src.includes("allowPayAtPickup: data.rental_allow_pay_at_pickup === true"),
      "maps allowPayAtPickup from DB as boolean true check"
    );

    // updateRentalSettings writes allowPayAtPickup, but only when the value is a boolean.
    const updateIdx = src.indexOf("export async function updateRentalSettings");
    const afterUpdate = src.slice(updateIdx);
    assert.ok(afterUpdate.includes("input.allowPayAtPickup !== undefined"), "updateRentalSettings handles allowPayAtPickup");
    assert.ok(
      afterUpdate.includes('if (typeof input.allowPayAtPickup === "boolean") {'),
      "updateRentalSettings accepts allowPayAtPickup only when typeof is boolean"
    );
    assert.ok(
      afterUpdate.includes("updatePayload.rental_allow_pay_at_pickup = input.allowPayAtPickup;"),
      "updateRentalSettings writes rental_allow_pay_at_pickup"
    );
  });

  test("rental-bookings.ts accepts paymentChoice and passes p_payment_choice to RPC", () => {
    const src = read("lib/actions/rental-bookings.ts");
    assert.ok(
      src.includes('paymentChoice?: "pickup" | null;'),
      "CreateRentalBookingInput includes paymentChoice"
    );
    assert.ok(
      src.includes("p_payment_choice: input.paymentChoice ?? null,"),
      "RPC call passes p_payment_choice"
    );
    // RPC name unchanged
    assert.ok(src.includes('"create_rental_booking"'), "RPC name remains create_rental_booking");
  });

  test("submitPublicRentalBooking parses choice, uses server-side settings, and passes engineChoice result", () => {
    const src = read("lib/actions/rental-public.ts");
    assert.ok(src.includes("paymentChoice?: unknown;"), "public input accepts unknown paymentChoice");
    assert.ok(src.includes('import { engineChoice, parsePaymentChoice } from "@/lib/rental/payment-choice";'), "imports pure helpers");
    assert.ok(src.includes("const parsedPaymentChoice = parsePaymentChoice(input.paymentChoice);"), "parses client value");
    // Server-side: reads policy/allow from DB-loaded business row (never trusts client)
    assert.ok(src.includes("rental_payment_policy"), "reads payment policy from server-side business row");
    assert.ok(src.includes("rental_allow_pay_at_pickup"), "reads allow flag from server-side business row");
    assert.ok(src.includes("const resolvedPaymentChoice = engineChoice(parsedPaymentChoice, {"), "computes engineChoice server-side");
    assert.ok(src.includes("paymentChoice: resolvedPaymentChoice,"), "passes resolved choice to internal call");

    // Ensure it does not pass the raw client value
    assert.ok(!src.includes("paymentChoice: input.paymentChoice"), "must not pass raw client paymentChoice");
    assert.ok(!src.includes("paymentChoice: parsedPaymentChoice,"), "must not pass parsed (un-gated) choice directly");
  });

  test("submitPublicRentalBooking keeps post-engine branching logic intact", () => {
    const src = read("lib/actions/rental-public.ts");
    assert.ok(
      src.includes('const dueOnline = Number((dueRow as { amount_due_online?: number | string | null } | null)?.amount_due_online ?? 0);'),
      "reads amount_due_online from DB after engine"
    );
    assert.ok(
      src.includes('if (confirmationMode === "instant" && process.env.STRIPE_SECRET_KEY && dueOnline > 0) {'),
      "Stripe branch unchanged (instant + key + dueOnline > 0)"
    );
    assert.ok(
      src.includes("const instantOffline = confirmationMode === \"instant\" && dueOnline === 0;"),
      "instant-offline branch unchanged"
    );
  });

  test("BookingFormBlock shows choice only when offered and submits it conditionally", () => {
    const src = read("components/site/blocks/rental/BookingFormBlock.tsx");
    assert.ok(src.includes("offersPaymentChoice"), "uses offersPaymentChoice");
    assert.ok(src.includes("const showPaymentChoice = settings"), "derives showPaymentChoice from settings");
    assert.ok(src.includes('useState<PaymentChoice>("online")'), "defaults to online");
    assert.ok(src.includes("{showPaymentChoice && ("), "renders only when offered");
    assert.ok(src.includes("<fieldset"), "uses fieldset");
    assert.ok(src.includes("<legend"), "uses legend");
    assert.ok(src.includes('type="radio"'), "uses radio inputs");
    assert.ok(src.includes('value="online"'), "has online option");
    assert.ok(src.includes('value="pickup"'), "has pickup option");
    assert.ok(src.includes("min-h-11"), "has min-h-11 touch target");
    assert.ok(src.includes("...(showPaymentChoice ? { paymentChoice } : {})"), "sends paymentChoice only when shown");

    // labels
    assert.ok(src.includes("paymentChoiceLabel: string;"), "label type added");
    assert.ok(src.includes('paymentChoiceLabel: "How would you like to pay?"'), "English default label");
    assert.ok(src.includes('paymentChoiceOnline: "Pay online now"'), "English default online");
    assert.ok(src.includes('paymentChoicePickup: "Pay at pickup"'), "English default pickup");
  });

  test("i18n keys added to en/fr RentalBooking.form", () => {
    const en = JSON.parse(read("messages/en.json"));
    const fr = JSON.parse(read("messages/fr.json"));
    const enForm = en.RentalBooking && en.RentalBooking.form;
    const frForm = fr.RentalBooking && fr.RentalBooking.form;
    assert.ok(enForm, "en RentalBooking.form exists");
    assert.ok(frForm, "fr RentalBooking.form exists");
    assert.equal(enForm.paymentChoiceLabel, "How would you like to pay?");
    assert.equal(enForm.paymentChoiceOnline, "Pay online now");
    assert.equal(enForm.paymentChoicePickup, "Pay at pickup");
    assert.equal(frForm.paymentChoiceLabel, "Comment souhaitez-vous payer ?");
    assert.equal(frForm.paymentChoiceOnline, "Payer en ligne maintenant");
    assert.equal(frForm.paymentChoicePickup, "Payer au retrait");

    // last keys in form object
    const enKeys = Object.keys(enForm);
    const frKeys = Object.keys(frForm);
    assert.deepEqual(enKeys.slice(-3), ["paymentChoiceLabel", "paymentChoiceOnline", "paymentChoicePickup"]);
    assert.deepEqual(frKeys.slice(-3), ["paymentChoiceLabel", "paymentChoiceOnline", "paymentChoicePickup"]);
  });
});
