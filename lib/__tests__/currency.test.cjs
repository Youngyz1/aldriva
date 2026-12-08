'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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

const posMoney = require('../pos/money.ts');
const currencyPromise = import('../currency.mjs');

const expected = [
  { code: 'USD', exponent: 2, minimum: 100n, methods: null },
  { code: 'NGN', exponent: 2, minimum: 50_000n, methods: ['NGN_CARD', 'NGN_BANK_TRANSFER'] },
  { code: 'GHS', exponent: 2, minimum: 1_000n, methods: ['MOMO_GHS'] },
  { code: 'XOF', exponent: 0, minimum: 500n, methods: ['MOMO_XOF'] },
  { code: 'XAF', exponent: 0, minimum: 500n, methods: ['MOMO_XAF'] },
  { code: 'KES', exponent: 2, minimum: 10_000n, methods: ['MOMO_KES'] },
];

test('supported currency table, exponents, and minimum placeholders cover all six currencies', async () => {
  const currency = await currencyPromise;
  assert.deepEqual(currency.SUPPORTED_CURRENCIES, expected.map(({ code }) => code));

  for (const item of expected) {
    assert.equal(currency.isSupportedCurrency(item.code.toLowerCase()), true);
    assert.equal(currency.normalizeCurrency(item.code.toLowerCase()), item.code);
    assert.equal(currency.currencyExponent(item.code), item.exponent);
    assert.equal(currency.MIN_DONATION_MINOR[item.code], item.minimum);
    assert.deepEqual(currency.getBachsPaymentMethodTypes(item.code), item.methods);
  }

  assert.equal(currency.isSupportedCurrency('EUR'), false);
  assert.equal(currency.normalizeCurrency('EUR'), null);
  assert.equal(currency.currencyExponent('EUR'), null);
  assert.deepEqual(currency.getBachsPaymentMethodTypes('EUR'), []);
});

test('exact major-to-minor parser accepts plain decimals and trailing zero precision only', async () => {
  const currency = await currencyPromise;

  assert.equal(currency.parseMajorToMinor('5000', 'XOF'), 5_000n);
  assert.equal(currency.parseMajorToMinor('5000.00', 'XOF'), 5_000n);
  assert.equal(currency.parseMajorToMinor('5000.5', 'XOF'), null);
  assert.equal(currency.parseMajorToMinor('12.345', 'USD'), null);
  assert.equal(currency.parseMajorToMinor('12.3400', 'USD'), 1_234n);
  assert.equal(currency.parseMajorToMinor(12.34, 'USD'), 1_234n);
  assert.equal(currency.parseMajorToMinor(5_000, 'XOF'), 5_000n);

  for (const value of ['-1', '1e3', '1,000', ' 12 ', '', 'garbage', 'NaN']) {
    assert.equal(currency.parseMajorToMinor(value, 'USD'), null, `accepted ${JSON.stringify(value)}`);
  }
  assert.equal(currency.parseMajorToMinor(null, 'USD'), null);
  assert.equal(currency.parseMajorToMinor(Number.NaN, 'USD'), null);
  assert.equal(currency.parseMajorToMinor(Number.POSITIVE_INFINITY, 'USD'), null);
  assert.equal(currency.parseMajorToMinor('12', 'EUR'), null);
});

test('bigint round trips preserve twelve-digit values without floating-point math', async () => {
  const currency = await currencyPromise;

  for (const item of expected) {
    const major = item.exponent === 0 ? '123456789012' : '123456789012.34';
    const minor = currency.parseMajorToMinor(major, item.code);
    assert.notEqual(minor, null);
    assert.equal(currency.formatMinorToMajor(minor, item.code), major);
  }

  assert.equal(currency.parseMajorToMinor('999999999999', 'XOF'), 999_999_999_999n);
  assert.equal(currency.parseMajorToMinor('999999999999', 'NGN'), 99_999_999_999_900n);
  assert.equal(currency.formatMinorToMajor(5_000n, 'XOF'), '5000');
  assert.equal(currency.formatMinorToMajor(1_234n, 'USD'), '12.34');
  assert.equal(currency.formatMinorToMajor(12n, 'USD'), '0.12');
  assert.equal(currency.formatMinorToMajor(12.34, 'USD'), null);
});

test('localized currency formatting keeps exact fractions and currency exponents', async () => {
  const currency = await currencyPromise;

  assert.equal(currency.formatMajorCurrency('12.3', 'USD', 'en-US'), '$12.30');
  assert.equal(currency.formatMajorCurrency('5000.00', 'XOF', 'en-US'), 'F CFA 5,000');
  assert.equal(currency.formatMajorCurrency('5000.5', 'XOF', 'en-US'), null);
  assert.equal(currency.formatMinorCurrency(1234n, 'NGN', 'en-US')?.includes('12.34'), true);
  assert.equal(currency.formatMinorCurrency(1234n, 'KES', 'en-US')?.includes('12.34'), true);
  assert.equal(currency.formatMinorCurrency(5000n, 'XAF', 'en-US')?.includes('.'), false);
  for (const code of currency.SUPPORTED_CURRENCIES) {
    const formatted = currency.formatMinorCurrency(currency.MIN_DONATION_MINOR[code], code, 'en-US');
    assert.equal(typeof formatted, 'string', `${code} did not format`);
    assert.ok(formatted.includes(code) || /[$€£¥₦₵]|CFA/.test(formatted), `${code} lacks currency marker`);
  }
});

test('goal presets and goal precision follow each launch currency', async () => {
  const currency = await currencyPromise;

  for (const code of currency.SUPPORTED_CURRENCIES) {
    assert.equal(currency.getGoalPresets(code).length, 3);
    assert.deepEqual(currency.getGoalPresets(code), currency.GOAL_PRESETS_MAJOR[code]);
    assert.ok(currency.getGoalPresets(code).every(Number.isSafeInteger));
  }

  assert.equal(currency.parseMajorToMinor('125.50', 'USD'), 12_550n);
  assert.equal(currency.parseMajorToMinor('125.50', 'NGN'), 12_550n);
  assert.equal(currency.parseMajorToMinor('125.50', 'GHS'), 12_550n);
  assert.equal(currency.parseMajorToMinor('125.50', 'KES'), 12_550n);
  assert.equal(currency.parseMajorToMinor('125.00', 'XOF'), 125n);
  assert.equal(currency.parseMajorToMinor('125.01', 'XAF'), null);
});

test('fundraiser create/edit forms expose the shared currency, exponent, and lock rules', () => {
  const root = path.resolve(__dirname, '../..');
  const createForm = fs.readFileSync(path.join(root, 'app/create-fundraiser/page.tsx'), 'utf8');
  const editForm = fs.readFileSync(path.join(root, 'app/fundraisers/edit/[id]/page.tsx'), 'utf8');
  assert.match(createForm, /name="currency"/);
  assert.match(createForm, /SUPPORTED_CURRENCIES\.map/);
  assert.match(createForm, /getGoalPresets\(form\.currency\)/);
  assert.match(createForm, /currencyExponent\(form\.currency\) === 0 \? "numeric" : "decimal"/);
  assert.match(createForm, /goalMinor < MIN_DONATION_MINOR/);
  assert.match(editForm, /disabled=\{currencyLocked\}/);
  const fundraiserDetailRoute = fs.readFileSync(path.join(root, 'app/api/dashboard/fundraisers/[id]/route.ts'), 'utf8');
  assert.match(fundraiserDetailRoute, /\.from\('donations'\)/);
  assert.match(fundraiserDetailRoute, /\.from\('bachs_donation_processing_jobs'\)/);
  assert.match(fundraiserDetailRoute, /currencyLocked:/);
  assert.match(editForm, /getGoalPresets\(form\.currency\)/);
  assert.match(editForm, /currencyExponent\(form\.currency\) === 0 \? "numeric" : "decimal"/);
  assert.match(editForm, /goalMinor < minimumMinor/);
});

test('platform total helpers add exact decimals by currency without cross-currency sums', async () => {
  const currency = await currencyPromise;
  const totals = currency.sumMajorAmountsByCurrency([
    { amount: '10.05', currency: 'usd' },
    { amount: '2.10', currency: 'USD' },
    { amount: '1250', currency: 'XOF' },
    { amount: '0.25', currency: 'GHS' },
  ]);
  assert.deepEqual(totals, { GHS: '0.25', USD: '12.15', XOF: '1250' });
  assert.match(currency.formatCurrencyTotals(totals), /USD/);
  assert.match(currency.formatCurrencyTotals(totals), /GHS/);
  assert.match(currency.formatCurrencyTotals(totals), /XOF/);
  assert.equal(currency.formatExactCurrency('1200', 'JPY', 'en-US')?.includes('1,200'), true);
  assert.deepEqual(currency.aggregateMajorAmountsByCurrency([
    { amount: '10.05', currency: 'USD' },
    { amount: '2.10', currency: 'USD' },
    { amount: '7.00', currency: 'GHS' },
  ]), {
    GHS: { total: '7.00', average: '7.00', largest: '7.00', count: 1 },
    USD: { total: '12.15', average: '6.08', largest: '10.05', count: 2 },
  });
});

test('currency exponent, exact parse, and exact format match the POS helper for shared codes', async () => {
  const currency = await currencyPromise;

  for (const item of expected) {
    const major = item.exponent === 0 ? '5000.00' : '1234.56';
    const minor = currency.parseMajorToMinor(major, item.code);

    assert.equal(currency.currencyExponent(item.code), posMoney.currencyExponent(item.code));
    assert.equal(minor, posMoney.parseDecimalToMinor(major, item.code));
    assert.equal(
      currency.formatMinorToMajor(minor, item.code),
      posMoney.minorToDecimalString(minor, item.code),
    );
  }
});
