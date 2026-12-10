'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..', '..');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function resolveWithAt(request, parent, isMain, options) {
  if (request.startsWith('@/')) {
    return origResolve.call(this, path.join(ROOT, request.slice(2)), parent, isMain, options);
  }
  return origResolve.call(this, request, parent, isMain, options);
};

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

const shared = require('../analytics/business/shared.ts');

test('parseAnalyticsPeriodDays defaults to 30 and supports 7, 30, 90', () => {
  assert.equal(shared.parseAnalyticsPeriodDays('7'), 7);
  assert.equal(shared.parseAnalyticsPeriodDays('7d'), 7);
  assert.equal(shared.parseAnalyticsPeriodDays('90'), 90);
  assert.equal(shared.parseAnalyticsPeriodDays('90d'), 90);
  assert.equal(shared.parseAnalyticsPeriodDays('30'), 30);
  assert.equal(shared.parseAnalyticsPeriodDays(undefined), 30);
  assert.equal(shared.parseAnalyticsPeriodDays('365'), 30);
});

test('computeDeltaPercent returns null when previous is 0 and rounds percent otherwise', () => {
  assert.equal(shared.computeDeltaPercent(120, 0), null);
  assert.equal(shared.computeDeltaPercent(0, 0), null);
  assert.equal(shared.computeDeltaPercent(0, 100), null);
  assert.equal(shared.computeDeltaPercent(150, 100), 50);
  assert.equal(shared.computeDeltaPercent(75, 100), -25);
});

test('mergeCurrencyComparisons keeps currencies separate and never sums them', () => {
  const result = shared.mergeCurrencyComparisons(
    { USD: 120, xof: 5000 },
    { USD: 100 }
  );
  // Note: addCurrencyAmount normalizes currency case; direct map keys stay distinct here
  assert.equal(result.length, 2);
  const usd = result.find((r) => r.currency === 'USD');
  assert.deepEqual(usd, { currency: 'USD', current: 120, previous: 100, deltaPercent: 20 });
});

test('minorToMajorAmount respects currency exponents (0, 2, 3)', () => {
  assert.equal(shared.minorToMajorAmount(1500, 'USD'), 15);
  assert.equal(shared.minorToMajorAmount(1500, 'XOF'), 1500);
  assert.equal(shared.minorToMajorAmount(1500, 'KWD'), 1.5);
});

test('resolveAnalyticsWindows builds exact 7/30/90-day buckets in business timezone', () => {
  const fixedNow = new Date('2026-06-15T14:00:00Z');
  const win7 = shared.resolveAnalyticsWindows(7, 'America/New_York', fixedNow);
  assert.equal(win7.currentDateKeys.length, 7);
  assert.equal(win7.currentEndDateKey, '2026-06-15');
  assert.equal(win7.currentStartDateKey, '2026-06-09');
  assert.equal(win7.previousEndDateKey, '2026-06-08');
  assert.equal(win7.previousStartDateKey, '2026-06-02');

  const win90 = shared.resolveAnalyticsWindows(90, 'UTC', fixedNow);
  assert.equal(win90.currentDateKeys.length, 90);
});

test('fetchAllRows paginates past 1,000 rows without truncation', async () => {
  const totalRows = 2350;
  const dataset = Array.from({ length: totalRows }, (_, i) => ({ id: i + 1 }));
  let pageCalls = 0;

  const rows = await shared.fetchAllRows(async (from, to) => {
    pageCalls += 1;
    return { data: dataset.slice(from, to + 1), error: null };
  });

  assert.equal(rows.length, totalRows);
  assert.equal(pageCalls, 3);
  assert.equal(rows[0].id, 1);
  assert.equal(rows[totalRows - 1].id, totalRows);
});
