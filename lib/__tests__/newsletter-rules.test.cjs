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

  const built = buildBroadcastHtml({
    language: 'fr',
    body: 'Bonjour <script>alert(1)</script>\n\nMerci',
    ...address,
    unsubscribeUrl: '{{{RESEND_UNSUBSCRIBE_URL}}}',
  });
  const html = built ? built.html : '';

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

test('buildBroadcastHtml renders a branded 600px table email', async () => {
  const { buildBroadcastHtml } = await rulesPromise;
  const address = {
    businessName: 'Aldriva LLC',
    postalAddress: '100 Example Street\nSuite 200\nNew York, NY 10001',
  };

  const html = buildBroadcastHtml({
    language: 'en',
    layout: 'announcement',
    subject: 'Hello <world>',
    body: 'First paragraph.\n\nSecond paragraph.',
    buttonText: 'Read more',
    buttonUrl: 'https://aldriva.com/news',
    siteUrl: 'https://aldriva.com',
    ...address,
    unsubscribeUrl: 'https://aldriva.com/newsletter/unsubscribe?token=abc',
  });

  assert.ok(html);
  assert.ok(html.subject === 'Hello <world>');
  assert.ok(html.html.includes('role="presentation"'));
  assert.ok(html.html.includes('width="600"'));
  assert.ok(html.html.includes('background: #ffffff'));
  assert.ok(html.html.includes('logo-horizontal.png'));
  assert.ok(html.html.includes('alt="Aldriva"'));
  assert.ok(html.html.includes('<h1'));
  assert.ok(html.html.includes('Hello &lt;world&gt;'));
  assert.ok(!html.html.includes('<script>'));
  assert.ok(html.html.includes('First paragraph.</p>'));
  assert.ok(html.html.includes('Second paragraph.</p>'));
  assert.ok(html.html.includes('background: #c2410c'));
  assert.ok(html.html.includes('href="https://aldriva.com/news"'));
  assert.ok(html.html.includes('Read more'));
  assert.ok(html.html.includes('Aldriva LLC'));
  assert.ok(html.html.includes('100 Example Street<br />Suite 200<br />New York, NY 10001'));
  assert.ok(html.html.includes('Unsubscribe'));
  assert.ok(html.html.includes('@media only screen and (max-width: 600px)'));
  assert.ok(html.html.includes('@media (prefers-color-scheme: dark)'));
});

test('buildBroadcastHtml escapes everything and only allows https links and images', async () => {
  const { buildBroadcastHtml } = await rulesPromise;
  const address = {
    businessName: 'Aldriva LLC',
    postalAddress: '100 Example Street',
  };

  const malicious = buildBroadcastHtml({
    language: 'en',
    body: '<img src="x" onerror="alert(1)">',
    buttonText: 'Click',
    buttonUrl: 'javascript:alert(1)',
    imageUrl: 'http://evil.com/track.png',
    siteUrl: 'https://aldriva.com',
    ...address,
    unsubscribeUrl: 'https://aldriva.com/u',
  });
  assert.ok(malicious);
  assert.ok(malicious.html.includes('&lt;img'));
  assert.ok(!malicious.html.includes('<img src="https://evil'));
  assert.ok(!malicious.html.includes('onerror="'));
  assert.ok(!malicious.html.includes("onerror='"));
  assert.ok(!malicious.html.includes('javascript:'));
  assert.ok(!malicious.html.includes('http://evil.com'));
  assert.ok(!malicious.html.includes('evil.com/track.png'));
  assert.ok(!malicious.html.includes('Click')); // http button dropped
  assert.ok(!malicious.html.includes('evil.com')); // http image dropped

  const mailto = buildBroadcastHtml({
    language: 'en',
    body: 'Hi',
    buttonText: 'Mail',
    buttonUrl: 'mailto:admin@example.com',
    siteUrl: 'https://aldriva.com',
    ...address,
    unsubscribeUrl: 'https://aldriva.com/u',
  });
  assert.ok(mailto);
  assert.ok(!mailto.html.includes('mailto:'));
  assert.ok(!mailto.html.includes('Mail')); // http button dropped
});

test('buildBroadcastHtml requires a postal footer and orders content by layout', async () => {
  const { buildBroadcastHtml } = await rulesPromise;
  const address = { businessName: 'Aldriva', postalAddress: '100 Example Street' };

  assert.equal(
    buildBroadcastHtml({
      language: 'en',
      body: 'Hi',
      buttonText: 'Go',
      buttonUrl: 'https://aldriva.com',
      siteUrl: 'https://aldriva.com',
      businessName: 'Aldriva',
      postalAddress: '',
      unsubscribeUrl: 'https://aldriva.com/u',
    }),
    null
  );

  const spotlight = buildBroadcastHtml({
    language: 'fr',
    layout: 'spotlight',
    subject: 'Spotlight',
    body: 'Short text.',
    imageUrl: 'https://aldriva.com/feature.jpg',
    imageDescription: 'Une photo de fonctionnalité',
    buttonText: 'Voir',
    buttonUrl: 'https://aldriva.com/page',
    siteUrl: 'https://aldriva.com',
    ...address,
    unsubscribeUrl: 'https://aldriva.com/u',
  });
  assert.ok(spotlight);
  const imageIndex = spotlight.html.indexOf('<img');
  const bodyIndex = spotlight.html.indexOf('Short text.</p>');
  assert.ok(imageIndex !== -1 && bodyIndex !== -1 && imageIndex < bodyIndex);
  assert.ok(spotlight.html.includes('alt="Une photo de fonctionnalité"'));

  const announcement = buildBroadcastHtml({
    language: 'en',
    layout: 'announcement',
    subject: 'News',
    body: 'Body text.',
    buttonText: 'Go',
    buttonUrl: 'https://aldriva.com/go',
    siteUrl: 'https://aldriva.com',
    ...address,
    unsubscribeUrl: 'https://aldriva.com/u',
  });
  assert.ok(announcement);
  const h1Index = announcement.html.indexOf('<h1');
  const bIndex = announcement.html.indexOf('Body text.</p>');
  const btnIndex = announcement.html.indexOf('href="https://aldriva.com/go"');
  assert.ok(h1Index !== -1 && bIndex !== -1 && btnIndex !== -1 && h1Index < bIndex && bIndex < btnIndex);

  const letter = buildBroadcastHtml({
    language: 'en',
    layout: 'letter',
    subject: 'A note',
    body: 'Plain words.',
    senderName: 'The Aldriva team',
    siteUrl: 'https://aldriva.com',
    ...address,
    unsubscribeUrl: 'https://aldriva.com/u',
  });
  assert.ok(letter);
  assert.ok(letter.html.includes('From The Aldriva team'));
  assert.ok(!letter.html.includes('Go')); // letter has no button
  assert.ok(!letter.html.includes('feature.jpg')); // letter has no content image
});

test('image description is used as alt text and falls back to the subject', async () => {
  const { buildBroadcastHtml, buildBroadcastText } = await rulesPromise;
  const address = {
    businessName: 'Aldriva LLC',
    postalAddress: '100 Example Street\nSuite 200',
  };

  const withDesc = buildBroadcastHtml({
    language: 'en',
    layout: 'spotlight',
    subject: 'Feature',
    body: 'Short text.',
    imageUrl: 'https://aldriva.com/feature.jpg',
    imageDescription: 'A product feature highlight',
    buttonText: 'Go',
    buttonUrl: 'https://aldriva.com/page',
    siteUrl: 'https://aldriva.com',
    ...address,
    unsubscribeUrl: 'https://aldriva.com/u',
  });
  assert.ok(withDesc);
  assert.ok(withDesc.html.includes('alt="A product feature highlight"'));

  const withoutDesc = buildBroadcastHtml({
    language: 'fr',
    layout: 'spotlight',
    subject: 'Spotlight',
    body: 'Court texte.',
    imageUrl: 'https://aldriva.com/feature.jpg',
    buttonText: 'Voir',
    buttonUrl: 'https://aldriva.com/page',
    siteUrl: 'https://aldriva.com',
    ...address,
    unsubscribeUrl: 'https://aldriva.com/u',
  });
  assert.ok(withoutDesc);
  assert.ok(withoutDesc.html.includes('alt="Spotlight"'));

  const text = buildBroadcastText({
    language: 'en',
    layout: 'spotlight',
    subject: 'Feature',
    body: 'Short text.',
    imageUrl: 'https://aldriva.com/feature.jpg',
    imageDescription: 'A product feature highlight',
    buttonText: 'Go',
    buttonUrl: 'https://aldriva.com/page',
    siteUrl: 'https://aldriva.com',
    ...address,
    unsubscribeUrl: 'https://aldriva.com/u',
  });
  assert.ok(text);
  assert.ok(text.text.includes('https://aldriva.com/feature.jpg'));
  assert.ok(text.text.includes('A product feature highlight'));
});

test('buildBroadcastText matches the HTML and is https-only', async () => {
  const { buildBroadcastHtml, buildBroadcastText } = await rulesPromise;
  const address = {
    businessName: 'Aldriva LLC',
    postalAddress: '100 Example Street\nSuite 200',
  };
  const input = {
    language: 'en',
    layout: 'spotlight',
    subject: 'Hello',
    body: 'First paragraph.\n\nSecond paragraph.',
    buttonText: 'Read more',
    buttonUrl: 'https://aldriva.com/news',
    imageUrl: 'https://aldriva.com/feature.jpg',
    senderName: 'The Aldriva team',
    siteUrl: 'https://aldriva.com',
    unsubscribeUrl: 'https://aldriva.com/u',
    ...address,
  };

  const html = buildBroadcastHtml(input);
  const text = buildBroadcastText(input);
  assert.ok(html && text);
  assert.equal(text.subject, html.subject);
  assert.ok(text.text.includes('Hello'));
  assert.ok(text.text.includes('First paragraph.'));
  assert.ok(text.text.includes('Second paragraph.'));
  assert.ok(text.text.includes('Read more: https://aldriva.com/news'));
  assert.ok(text.text.includes('https://aldriva.com/feature.jpg'));
  assert.ok(text.text.includes('From The Aldriva team'));
  assert.ok(text.text.includes('Aldriva LLC'));
  assert.ok(text.text.includes('100 Example Street'));
  assert.ok(text.text.includes('Suite 200'));
  assert.ok(text.text.includes('Unsubscribe: https://aldriva.com/u'));

  const httpOnly = buildBroadcastText({
    ...input,
    buttonUrl: 'http://aldriva.com/news',
    imageUrl: 'http://aldriva.com/feature.jpg',
  });
  assert.ok(httpOnly);
  assert.ok(!httpOnly.text.includes('aldriva.com/news'));
  assert.ok(!httpOnly.text.includes('aldriva.com/feature.jpg'));

  assert.equal(
    buildBroadcastText({ ...input, postalAddress: '' }),
    null
  );
});
