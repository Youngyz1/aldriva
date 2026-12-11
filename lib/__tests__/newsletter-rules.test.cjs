'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const rulesPromise = import('../newsletter-rules.mjs');

const address = {
  businessName: 'Aldriva LLC',
  postalAddress: '100 Example Street\nSuite 200\nNew York, NY 10001',
};

test('normalizes and validates email addresses', async () => {
  const { normalizeEmail, isValidEmail } = await rulesPromise;

  assert.equal(normalizeEmail('  Reader@Example.COM '), 'reader@example.com');
  assert.equal(normalizeEmail(null), '');
  assert.equal(isValidEmail('reader@example.com'), true);
  assert.equal(isValidEmail('  READER@EXAMPLE.COM  '), true);
  assert.equal(isValidEmail('not-an-email'), false);
  assert.equal(isValidEmail('a@b'), false);
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidEmail(`${'a'.repeat(320)}@example.com`), false);
});

test('content hash is stable and changes with any language copy', async () => {
  const { newsletterContentHash } = await rulesPromise;

  const base = {
    subjectEn: 'Hello',
    subjectFr: 'Bonjour',
    bodyEn: 'First line\nSecond line',
    bodyFr: 'Première ligne',
  };

  assert.equal(newsletterContentHash(base), newsletterContentHash({ ...base }));

  // CRLF and outer whitespace are normalized.
  assert.equal(
    newsletterContentHash(base),
    newsletterContentHash({
      subjectEn: '  Hello  ',
      subjectFr: 'Bonjour',
      bodyEn: 'First line\r\nSecond line',
      bodyFr: 'Première ligne',
    })
  );

  assert.notEqual(newsletterContentHash(base), newsletterContentHash({ ...base, subjectEn: 'Hello!' }));
  assert.notEqual(newsletterContentHash(base), newsletterContentHash({ ...base, bodyFr: 'Autre' }));
});

test('footer refuses to render without a real business name and address', async () => {
  const { buildEmailFooter } = await rulesPromise;

  assert.equal(buildEmailFooter({ businessName: 'Aldriva', postalAddress: '' }), null);
  assert.equal(buildEmailFooter({ businessName: ' ', postalAddress: '1 Street' }), null);

  const footer = buildEmailFooter(address);
  assert.ok(footer.includes('Aldriva LLC'));
  assert.ok(footer.includes('100 Example Street'));
  assert.ok(footer.includes('<br />'));
});

test('broadcast escapes copy and always includes the unsubscribe link', async () => {
  const { buildBroadcastHtml } = await rulesPromise;

  const html = buildBroadcastHtml({
    language: 'fr',
    body: 'Bonjour <script>alert(1)</script>\n\nMerci',
    ...address,
    unsubscribeUrl: '{{{RESEND_UNSUBSCRIBE_URL}}}',
  });

  assert.ok(html);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('{{{RESEND_UNSUBSCRIBE_URL}}}'));
  assert.ok(html.includes('Se désabonner'));
  assert.ok(html.includes('Merci'));
});

test('broadcast refuses empty copy and a missing postal footer', async () => {
  const { buildBroadcastHtml } = await rulesPromise;

  assert.equal(
    buildBroadcastHtml({ language: 'en', body: '   ', ...address, unsubscribeUrl: 'https://example.com/u' }),
    null
  );
  assert.equal(
    buildBroadcastHtml({
      language: 'en',
      body: 'Hello',
      businessName: 'Aldriva',
      postalAddress: '',
      unsubscribeUrl: 'https://example.com/u',
    }),
    null
  );
});

test('newsletterCompleteLanguages returns languages with both subject and body', async () => {
  const { newsletterCompleteLanguages } = await rulesPromise;

  assert.deepEqual(
    newsletterCompleteLanguages({ subjectEn: 'Hi', subjectFr: '', bodyEn: 'Hello', bodyFr: '' }),
    ['en']
  );
  assert.deepEqual(
    newsletterCompleteLanguages({ subjectEn: '', subjectFr: 'Salut', bodyEn: '', bodyFr: 'Bonjour' }),
    ['fr']
  );
  assert.deepEqual(
    newsletterCompleteLanguages({ subjectEn: 'Hi', subjectFr: 'Salut', bodyEn: 'Hello', bodyFr: 'Bonjour' }),
    ['en', 'fr']
  );
  assert.deepEqual(
    newsletterCompleteLanguages({ subjectEn: 'Hi', subjectFr: '', bodyEn: '', bodyFr: '' }),
    []
  );
  assert.deepEqual(
    newsletterCompleteLanguages({ subjectEn: '', subjectFr: '', bodyEn: '', bodyFr: '' }),
    []
  );
  assert.deepEqual(
    newsletterCompleteLanguages({ subjectEn: 'Hi ', subjectFr: '  ', bodyEn: ' Hello ', bodyFr: '  ' }),
    ['en']
  );
});

test('confirmation email is localized and carries confirm and unsubscribe links', async () => {
  const { buildConfirmationEmail } = await rulesPromise;

  const en = buildConfirmationEmail({
    language: 'en',
    confirmUrl: 'https://aldriva.com/newsletter/confirm?token=abc',
    unsubscribeUrl: 'https://aldriva.com/newsletter/unsubscribe?token=def',
    ...address,
  });
  const fr = buildConfirmationEmail({
    language: 'fr',
    confirmUrl: 'https://aldriva.com/newsletter/confirm?token=abc',
    unsubscribeUrl: 'https://aldriva.com/newsletter/unsubscribe?token=def',
    ...address,
  });

  assert.ok(en && fr);
  assert.ok(en.subject.includes('Confirm'));
  assert.ok(fr.subject.includes('Confirmez'));
  assert.ok(en.html.includes('newsletter/confirm?token=abc'));
  assert.ok(en.html.includes('newsletter/unsubscribe?token=def'));
  assert.ok(en.html.includes('Unsubscribe'));
  assert.ok(fr.html.includes('Se désabonner'));
  assert.equal(
    buildConfirmationEmail({
      language: 'en',
      confirmUrl: 'https://aldriva.com/c',
      unsubscribeUrl: 'https://aldriva.com/u',
      businessName: 'Aldriva',
      postalAddress: '',
    }),
    null
  );
});
