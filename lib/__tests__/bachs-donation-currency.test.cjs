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
  { code: 'USD', expected: '1.00', methods: undefined },
  { code: 'NGN', expected: '500.00', methods: ['NGN_CARD', 'NGN_BANK_TRANSFER'] },
  { code: 'GHS', expected: '10.00', methods: ['MOMO_GHS'] },
  { code: 'XOF', expected: '500', methods: ['MOMO_XOF'] },
  { code: 'XAF', expected: '500', methods: ['MOMO_XAF'] },
  { code: 'KES', expected: '100.00', methods: ['MOMO_KES'] },
];

function fixtures(code, amount) {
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
      metadata: { kind: 'donation', fundraiser_id: id, checkout_attempt_id: attempt, total_amount: amount, currency: code },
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

for (const { code, expected, methods } of cases) {
  test(`Bachs validator accepts exact ${code} and rejects currency/amount/settlement mismatches`, () => {
    const exact = fixtures(code, expected);
    const verified = validateBachsDonationPayment(exact.event, exact.checkout, code);
    assert.equal(verified.currency, code);
    assert.equal(verified.totalMinor, currency.parseMajorToMinor(expected, code));

    const wrongCurrency = fixtures(code, expected);
    wrongCurrency.event.currency = code === 'USD' ? 'NGN' : 'USD';
    assert.throws(
      () => validateBachsDonationPayment(wrongCurrency.event, wrongCurrency.checkout, code),
      /amount_or_currency_mismatch/
    );

    const lowercaseCurrency = fixtures(code, expected);
    lowercaseCurrency.event.currency = code.toLowerCase();
    assert.throws(
      () => validateBachsDonationPayment(lowercaseCurrency.event, lowercaseCurrency.checkout, code),
      /amount_or_currency_mismatch/
    );

    const wrongAmount = fixtures(code, expected);
    wrongAmount.event.amount = currency.formatMinorToMajor(
      currency.parseMajorToMinor(expected, code) + 1n,
      code
    );
    assert.throws(
      () => validateBachsDonationPayment(wrongAmount.event, wrongAmount.checkout, code),
      /amount_or_currency_mismatch/
    );

    {
      const forgedSettlement = fixtures(code, expected);
      forgedSettlement.event.currency = code === 'USD' ? 'NGN' : 'USD';
      forgedSettlement.event.amount = code === 'USD' ? '1.00' : '1.00';
      forgedSettlement.event.settlement_currency = 'USD';
      forgedSettlement.event.settlement_amount = code === 'USD'
        ? currency.formatMinorToMajor(currency.parseMajorToMinor(expected, code) + 1n, code)
        : expected;
      if (code !== 'USD') {
        forgedSettlement.event.currency = 'USD';
      }
      assert.throws(
        () => validateBachsDonationPayment(forgedSettlement.event, forgedSettlement.checkout, code),
        /amount_or_currency_mismatch/
      );
    }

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
    assert.deepEqual(checkout.request.payment_method_types, methods);
    if (code === 'USD') assert.equal('payment_method_types' in checkout.request, false);
  });
}
