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

const nav = require('../event-dashboard-navigation.ts');
const fundraiserDashboard = require('../fundraiser-dashboard.ts');

test('event sidebar includes Analytics for owners/managers and never for ticket_scanner', () => {
  const ownerTabs = nav.getEventSubNavTabs('evt-1', 'owner');
  assert.ok(ownerTabs.some((t) => t.id === 'analytics' && t.href === '/dashboard/events/evt-1/analytics'));

  const managerTabs = nav.getEventSubNavTabs('evt-1', 'event_manager');
  assert.ok(managerTabs.some((t) => t.id === 'analytics'));

  const scannerTabs = nav.getEventSubNavTabs('evt-1', 'ticket_scanner');
  assert.equal(scannerTabs.some((t) => t.id === 'analytics'), false);
});

test('anonymous fundraiser donations are never identified or merged with named donors', () => {
  assert.equal(fundraiserDashboard.isAnonymousDonation({ donor_name: null }), true);
  assert.equal(fundraiserDashboard.isAnonymousDonation({ donor_name: '' }), true);
  assert.equal(fundraiserDashboard.isAnonymousDonation({ donor_name: 'Anonymous' }), true);
  assert.equal(fundraiserDashboard.isAnonymousDonation({ donor_name: 'Mike' }), false);
});
