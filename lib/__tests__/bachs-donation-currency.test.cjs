'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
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

const currency = require('../currency.mjs');
const { buildBachsDonationCheckout, validateBachsDonationPayment } = require('../bachs-donation.ts');

const id = '11111111-1111-4111-8111-111111111111';
const attempt = '22222222-2222-4222-8222-222222222222';
const reference = `aldriva_donation_${attempt}`;
const cases = [
  { code: 'USD', expected: '1.00' },
  { code: 'NGN', expected: '500.00' },
  { code: 'GHS', expected: '10.00' },
  { code: 'XOF', expected: '500' },
  { code: 'XAF', expected: '500' },
  { code: 'KES', expected: '100.00' },
];

function fixtures(code, amount = cases.find((item) => item.code === code).expected) {
  const metadata = {
    kind: 'donation',
    fundraiser_id: id,
    fundraiser_slug: 'campaign',
    checkout_attempt_id: attempt,
    donor_name: 'A Donor',
    donor_name_real: 'A Donor',
    donor_email: 'donor@example.com',
    user_id: '',
    message: '',
    donation_amount: amount,
    tip_amount: currency.currencyExponent(code) === 0 ? '0' : '0.00',
    total_amount: amount,
    currency: code,
    anonymous: 'false',
  };
  return {
    event: {
      checkout_id: 'checkout-1',
      reference,
      status: 'SUCCEEDED',
      amount,
      currency: code,
      metadata: {
        kind: 'donation',
        fundraiser_id: id,
        checkout_attempt_id: attempt,
        total_amount: amount,
        currency: code,
      },
    },
    checkout: {
      checkout_id: 'checkout-1',
      status: 'completed',
      payment_status: 'succeeded',
      amount,
      currency: code,
      recurring: null,
      session_mode: 'CART',
      reference,
      metadata,
      customer_details: { email: 'donor@example.com' },
      customer: null,
    },
  };
}

function foreignChargeFixture(code, settlementAmount) {
  const fixture = fixtures(code);
  fixture.event.currency = code === 'USD' ? 'NGN' : 'USD';
  fixture.event.amount = '98.76';
  fixture.event.settlement_currency = code;
  fixture.event.settlement_amount = settlementAmount;
  return fixture;
}

function assertCurrencyMismatch(fixture, code) {
  assert.throws(
    () => validateBachsDonationPayment(fixture.event, fixture.checkout, code),
    /amount_or_currency_mismatch/
  );
}

for (const { code, expected } of cases) {
  test(`accepts an exact ${code} charge in campaign currency`, () => {
    const fixture = fixtures(code, expected);
    const verified = validateBachsDonationPayment(fixture.event, fixture.checkout, code);
    assert.equal(verified.currency, code);
    assert.equal(verified.totalMinor, currency.parseMajorToMinor(expected, code));
  });

  test(`accepts a foreign ${code} charge when exact settlement is in campaign currency`, () => {
    const fixture = foreignChargeFixture(code, expected);
    const verified = validateBachsDonationPayment(fixture.event, fixture.checkout, code);
    assert.equal(verified.currency, code);
    assert.equal(verified.totalMinor, currency.parseMajorToMinor(expected, code));
  });

  test(`rejects a foreign ${code} charge when settlement amount differs by one minor unit`, () => {
    const expectedMinor = currency.parseMajorToMinor(expected, code);
    const wrongSettlement = currency.formatMinorToMajor(expectedMinor + 1n, code);
    assertCurrencyMismatch(foreignChargeFixture(code, wrongSettlement), code);
  });

  test(`rejects a ${code} payment charged and settled outside campaign currency`, () => {
    const otherCurrencies = cases.filter((item) => item.code !== code).map((item) => item.code);
    const fixture = fixtures(code, expected);
    fixture.event.currency = otherCurrencies[0];
    fixture.event.settlement_currency = otherCurrencies[1];
    fixture.event.settlement_amount = expected;
    assertCurrencyMismatch(fixture, code);
  });

  test(`rejects a foreign ${code} charge when settlement fields are missing`, () => {
    for (const missingField of ['settlement_currency', 'settlement_amount']) {
      const fixture = foreignChargeFixture(code, expected);
      delete fixture.event[missingField];
      assertCurrencyMismatch(fixture, code);
    }
  });

  test(`rejects ${code} metadata and checkout currency mismatches`, () => {
    const otherCurrency = cases.find((item) => item.code !== code).code;
    const wrongMetadata = fixtures(code, expected);
    wrongMetadata.checkout.metadata.currency = otherCurrency;
    assertCurrencyMismatch(wrongMetadata, code);

    const wrongCheckout = fixtures(code, expected);
    wrongCheckout.checkout.currency = otherCurrency;
    assertCurrencyMismatch(wrongCheckout, code);
  });

  test(`keeps ${code} checkout pricing and billing currency without a payment-method restriction`, () => {
    const checkout = buildBachsDonationCheckout({
      fundraiserId: id,
      fundraiserSlug: 'campaign',
      fundraiserTitle: 'Campaign',
      donorName: 'A Donor',
      donorEmail: '',
      donorUserId: '',
      message: '',
      anonymous: false,
      donationMinor: currency.MIN_DONATION_MINOR[code],
      tipMinor: 0n,
      currency: code,
      checkoutAttemptId: attempt,
      successUrl: 'https://aldriva.example/success',
      cancelUrl: 'https://aldriva.example/cancel',
    });
    assert.equal(checkout.request.pricing.amount, expected);
    assert.equal(checkout.request.pricing.currency, code);
    assert.equal(checkout.request.billing_currency, code);
    assert.equal(checkout.request.metadata.currency, code);
    assert.equal('payment_method_types' in checkout.request, false);
  });
}

for (const { code, expected } of cases) {
  test(`rejects non-exact charge precision for ${code} in campaign currency`, () => {
    const fixture = fixtures(code, expected);
    const expectedMinor = currency.parseMajorToMinor(expected, code);
    fixture.event.amount = currency.formatMinorToMajor(expectedMinor + 1n, code);
    assertCurrencyMismatch(fixture, code);
  });

  test(`rejects lowercase event charge currency for ${code}`, () => {
    const fixture = fixtures(code, expected);
    fixture.event.currency = code.toLowerCase();
    assertCurrencyMismatch(fixture, code);
  });
}
