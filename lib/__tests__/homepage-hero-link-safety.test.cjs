const assert = require("node:assert/strict");
const { test } = require("node:test");

async function safety() {
  return import("../homepage-hero-link-safety.mjs");
}

test("public IP check blocks private, special-use, and mapped-private addresses", async () => {
  const { isPublicAddress } = await safety();
  for (const address of [
    "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254",
    "172.20.1.1", "192.168.1.1", "198.18.0.1", "224.0.0.1",
    "::1", "fc00::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1",
    "2001:db8::1", "2002:7f00:1::1",
  ]) assert.equal(isPublicAddress(address), false, address);

  for (const address of ["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"]) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

test("Aldriva paths and configured-host URLs save as paths; outside URLs stay HTTPS", async () => {
  const { normalizeHomepageHeroLink } = await safety();
  const path = normalizeHomepageHeroLink("/fr/events/coffee?src=home#venue", "https://aldriva.example");
  assert.equal(path.kind, "aldriva");
  assert.equal(path.storedLink, "/fr/events/coffee?src=home#venue");

  const full = normalizeHomepageHeroLink("https://aldriva.example/products/tea", "https://aldriva.example");
  assert.equal(full.kind, "aldriva");
  assert.equal(full.storedLink, "/products/tea");

  const alias = normalizeHomepageHeroLink("https://www.aldriva.example/fr/about", "https://app.aldriva.example", ["https://www.aldriva.example"]);
  assert.equal(alias.kind, "aldriva");
  assert.equal(alias.storedLink, "/fr/about");

  const outside = normalizeHomepageHeroLink("https://shop.example/product/1", "https://aldriva.example");
  assert.equal(outside.kind, "external");
  assert.equal(outside.storedLink, "https://shop.example/product/1");

  assert.throws(() => normalizeHomepageHeroLink("http://outside.example/page", "https://aldriva.example"), /HTTPS/);
  assert.throws(() => normalizeHomepageHeroLink("//outside.example/page", "https://aldriva.example"), /Protocol-relative/);
  assert.throws(() => normalizeHomepageHeroLink("https://user:pass@outside.example/page", "https://aldriva.example"), /credentials/);
  assert.throws(() => normalizeHomepageHeroLink("javascript:alert(1)", "https://aldriva.example"), /valid link|HTTPS/);
  assert.throws(() => normalizeHomepageHeroLink("data:text/html,unsafe", "https://aldriva.example"), /HTTPS/);
  assert.throws(() => normalizeHomepageHeroLink("https://outside.example:8443/page", "https://aldriva.example"), /ports 80 and 443/);
  assert.equal(normalizeHomepageHeroLink("https://outside.example:80/page", "https://aldriva.example").kind, "external");
});

test("manual hero link input validates shape without reading the linked page", async () => {
  const { normalizeHomepageHeroLink } = await safety();
  const { validateHomepageHeroManualPayload } = await import("../homepage-hero-manual-rules.mjs");
  const normalize = (value) => normalizeHomepageHeroLink(value, "https://aldriva.example");
  const limits = { maxBytes: 1024, allowedTypes: ["image/jpeg", "image/png"] };
  const payload = { link: " /events/a ", titleEn: " Event title ", titleFr: "", imageSize: 12, imageType: "image/jpeg" };
  const oldFetch = global.fetch;
  global.fetch = () => { throw new Error("manual path must not fetch"); };
  try {
    assert.deepEqual(validateHomepageHeroManualPayload(payload, normalize, limits), {
      ok: true,
      value: { link_url: "/events/a", title_en: "Event title", title_fr: "Event title" },
    });
    assert.equal(validateHomepageHeroManualPayload({ ...payload, link: "https://aldriva.example/fr/page" }, normalize, limits).value.link_url, "/fr/page");
    assert.equal(validateHomepageHeroManualPayload({ ...payload, link: "https://shop.example/page" }, normalize, limits).value.link_url, "https://shop.example/page");
  } finally {
    global.fetch = oldFetch;
  }
  for (const link of ["https://user:pass@shop.example/page", "https://localhost/page", "https://image.internal/page", "https://127.0.0.1/page", "http://shop.example/page", "//shop.example/page", "shop.example/page"]) {
    assert.deepEqual(validateHomepageHeroManualPayload({ ...payload, link }, normalize, limits), { ok: false, reason: "invalid_link" }, link);
  }
  assert.deepEqual(validateHomepageHeroManualPayload({ ...payload, imageSize: 0 }, normalize, limits), { ok: false, reason: "invalid_image" });
  assert.deepEqual(validateHomepageHeroManualPayload({ ...payload, imageSize: 1025 }, normalize, limits), { ok: false, reason: "invalid_image" });
  assert.deepEqual(validateHomepageHeroManualPayload({ ...payload, titleEn: " " }, normalize, limits), { ok: false, reason: "invalid_title" });
});

test("manual fallback is offered only for page-read, timeout and share-picture failures", async () => {
  const { shouldOfferHomepageHeroManualFallback } = await import("../homepage-hero-manual-rules.mjs");
  for (const reason of [
    new Error("The page could not be read publicly (HTTP 403)."),
    new Error("The remote host lookup timed out."),
    new Error("No share picture was found. This link needs og:image or twitter:image."),
  ]) assert.equal(shouldOfferHomepageHeroManualFallback(reason), true);
  for (const reason of [
    new Error("Private or internal hosts cannot be fetched."),
    new Error("This Aldriva page is not public and cannot be saved."),
    new Error("Could not save the image to CMS media storage."),
  ]) assert.equal(shouldOfferHomepageHeroManualFallback(reason), false);
});

test("Aldriva login redirects are recognized and site suffixes are removed safely", async () => {
  const { isAldrivaLoginPath, stripAldrivaTitleSuffix } = await safety();
  for (const path of ["/login", "/fr/sign-in/", "/signin", "/auth/login"]) {
    assert.equal(isAldrivaLoginPath(path), true, path);
  }
  assert.equal(isAldrivaLoginPath("/events/login-to-win"), false);
  assert.equal(stripAldrivaTitleSuffix("Event Name — Aldriva"), "Event Name");
  assert.equal(stripAldrivaTitleSuffix("Event Name — Aldriva Directory"), "Event Name");
  assert.equal(stripAldrivaTitleSuffix("Event Name | Aldriva"), "Event Name");
  assert.equal(stripAldrivaTitleSuffix("Aldriva — Aldriva"), "Aldriva");
  assert.equal(stripAldrivaTitleSuffix(" — Aldriva"), " — Aldriva");
  assert.equal(stripAldrivaTitleSuffix("Event Name | Another Site"), "Event Name | Another Site");
});

test("only configured Aldriva and storage origins are eligible for direct video playback", async () => {
  const { isOriginInAllowlist } = await safety();
  const allowed = ["https://aldriva.example", "https://media.aldriva.example", "https://project.supabase.co"];
  assert.equal(isOriginInAllowlist("/videos/hero.mp4", "https://aldriva.example", allowed), true);
  assert.equal(isOriginInAllowlist("https://project.supabase.co/storage/v1/object/public/videos/hero.mp4", "https://aldriva.example", allowed), true);
  assert.equal(isOriginInAllowlist("https://outside.example/hero.mp4", "https://aldriva.example", allowed), false);
  assert.equal(isOriginInAllowlist("http://media.aldriva.example/hero.mp4", "https://aldriva.example", allowed), false);
});

test("safe fetch validates every redirect target before making the next request", async () => {
  const { fetchSafeResource } = await safety();
  let requests = 0;
  await assert.rejects(fetchSafeResource("https://public.example/page", {
    lookupHost: async (hostname) => hostname === "public.example"
      ? [{ address: "93.184.216.34", family: 4 }]
      : [{ address: "127.0.0.1", family: 4 }],
    requestImpl: async () => {
      requests += 1;
      return {
        status: 302,
        headers: { location: "https://internal.example/admin" },
        body: new Uint8Array(),
      };
    },
  }), /Private or internal/);
  assert.equal(requests, 1);

  let portRequests = 0;
  await assert.rejects(fetchSafeResource("https://public.example/page", {
    lookupHost: async () => [{ address: "93.184.216.34", family: 4 }],
    requestImpl: async () => {
      portRequests += 1;
      return {
        status: 302,
        headers: { location: "https://cdn.example:8443/page" },
        body: new Uint8Array(),
      };
    },
  }), /ports 80 and 443/);
  assert.equal(portRequests, 1);
});

test("safe fetch follows bounded public redirects and enforces response size", async () => {
  const { fetchSafeResource } = await safety();
  const lookedUp = [];
  const result = await fetchSafeResource("https://source.example/page", {
    maxBytes: 10,
    lookupHost: async (hostname) => {
      lookedUp.push(hostname);
      return [{ address: hostname === "source.example" ? "93.184.216.34" : "1.1.1.1", family: 4 }];
    },
    requestImpl: async (url) => url.hostname === "source.example"
      ? { status: 301, headers: { location: "https://cdn.example/page" }, body: new Uint8Array() }
      : { status: 200, headers: { "content-type": "text/html" }, body: new Uint8Array([1, 2, 3]) },
  });
  assert.deepEqual(lookedUp, ["source.example", "cdn.example"]);
  assert.equal(result.finalUrl.hostname, "cdn.example");
  assert.equal(result.body.length, 3);

  await assert.rejects(fetchSafeResource("https://source.example/page", {
    maxBytes: 2,
    lookupHost: async () => [{ address: "93.184.216.34", family: 4 }],
    requestImpl: async () => ({ status: 200, headers: {}, body: new Uint8Array([1, 2, 3]) }),
  }), /size limit/);
});

test("page reader prefers OG metadata, falls back to Twitter image and title, and detects French", async () => {
  const { extractPageMetadata } = await safety();
  const html = '<html><head><title>Page title</title>' +
    '<meta property="og:image" content="https://cdn.example/og.webp">' +
    '<meta name="twitter:image" content="https://cdn.example/twitter.jpg">' +
    '<meta property="og:title" content="OG title">' +
    '<meta property="og:title:fr" content="Titre">' +
    '<link rel="alternate" hreflang="fr-FR" href="/fr/page">' +
    '<meta name="robots" content="noindex, nofollow"></head></html>';
  const meta = extractPageMetadata(html);
  assert.equal(meta.title, "OG title");
  assert.equal(meta.titleFr, "Titre");
  assert.equal(meta.image, "https://cdn.example/og.webp");
  assert.equal(meta.frenchHref, "/fr/page");
  assert.equal(meta.noIndex, true);

  const fallback = extractPageMetadata('<title>Fallback title</title><meta name="twitter:image" content="/share.jpg">');
  assert.equal(fallback.title, "Fallback title");
  assert.equal(fallback.image, "/share.jpg");
});

test("page reader recognizes silent hero background video and direct video metadata", async () => {
  const { extractPageMetadata } = await safety();
  const background = extractPageMetadata('<video class="hero-background" muted loop src="/hero.webm"></video>');
  assert.equal(background.video, "/hero.webm");

  const noisy = extractPageMetadata('<video class="hero-background" autoplay src="/sound.mp4"></video>');
  assert.equal(noisy.video, "");

  const shareVideo = extractPageMetadata('<meta property="og:video" content="https://cdn.example/hero.mp4">');
  assert.equal(shareVideo.video, "https://cdn.example/hero.mp4");
});

test("crawler requests use an honest identity and standard negotiation headers", async () => {
  const { fetchCanonicalVideoPreview, homepageHeroCrawlerHeaders } = await safety();
  const expected = homepageHeroCrawlerHeaders("https://aldriva.example");
  assert.equal(expected["User-Agent"], "AldrivaLinkPreview/1.0 (+https://aldriva.example/advertise)");
  assert.match(expected.Accept, /text\/html/);
  assert.match(expected["Accept-Language"], /^en-US,en;q=0\.9$/);
  assert.equal(Object.keys(expected).some((key) => /cookie|authorization/i.test(key)), false);
  assert.equal(/Mozilla|Chrome|Safari/i.test(expected["User-Agent"]), false);

  const requests = [];
  const result = await fetchCanonicalVideoPreview("https://www.youtube.com/watch?v=dQw4w9WgXcQ", {
    siteAddress: "https://aldriva.example",
    lookupHost: async () => [{ address: "93.184.216.34", family: 4 }],
    requestImpl: async (url, _addresses, options) => {
      requests.push({ url, headers: options.headers });
      if (url.pathname === "/oembed") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          body: Buffer.from(JSON.stringify({
            title: "Video title",
            thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
          })),
        };
      }
      return { status: 200, headers: { "content-type": "image/jpeg" }, body: Buffer.from([0xff, 0xd8, 0xff]) };
    },
  });
  assert.equal(result.title, "Video title");
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.headers["User-Agent"], expected["User-Agent"]);
    assert.equal(request.headers["Accept-Language"], expected["Accept-Language"]);
    assert.equal(Object.keys(request.headers).some((key) => /cookie|authorization/i.test(key)), false);
  }
});

test("oversized HTML returns only the capped head so metadata can still be parsed", async () => {
  const { extractPageMetadata, fetchSafeResource } = await safety();
  const html = '<!doctype html><html><head><meta property="og:title" content="Partial title">' +
    '<meta property="og:image" content="https://cdn.example/preview.jpg"></head><body>' +
    "x".repeat(512);
  const result = await fetchSafeResource("https://public.example/large", {
    maxBytes: 256,
    lookupHost: async () => [{ address: "93.184.216.34", family: 4 }],
    requestImpl: async () => ({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "content-length": String(Buffer.byteLength(html)) },
      body: Buffer.from(html),
    }),
  });
  assert.equal(result.body.byteLength, 256);
  assert.equal(result.truncated, true);
  const metadata = extractPageMetadata(new TextDecoder().decode(result.body));
  assert.equal(metadata.title, "Partial title");
  assert.equal(metadata.image, "https://cdn.example/preview.jpg");
});

test("canonical video IDs and thumbnail host allow-lists are strict", async () => {
  const { getCanonicalVideoEmbed, isAllowedVideoThumbnailUrl } = await safety();
  assert.equal(getCanonicalVideoEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ").videoId, "dQw4w9WgXcQ");
  assert.equal(getCanonicalVideoEmbed("https://youtube.com/watch?v=abcdefghij_").platform, "youtube");
  for (const url of [
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/watch?v=abcdefghij_XX",
    "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
  ]) assert.equal(getCanonicalVideoEmbed(url), null, url);

  assert.equal(getCanonicalVideoEmbed("https://vimeo.com/76979871").videoId, "76979871");
  assert.equal(getCanonicalVideoEmbed("https://vimeo.com/12345678901234567890").platform, "vimeo");
  for (const url of [
    "https://vimeo.com/not-a-number",
    "https://vimeo.com/123/456",
    "https://player.vimeo.com/video/76979871",
    "https://vimeo.com:8443/76979871",
  ]) assert.equal(getCanonicalVideoEmbed(url), null, url);

  assert.equal(isAllowedVideoThumbnailUrl("https://i.ytimg.com/vi/id/thumb.jpg", "youtube"), true);
  assert.equal(isAllowedVideoThumbnailUrl("https://i.vimeocdn.com/video/1.jpg", "vimeo"), true);
  for (const url of [
    "https://evil.example/thumb.jpg",
    "https://i.ytimg.com.evil.example/thumb.jpg",
    "http://i.ytimg.com/thumb.jpg",
    "https://user@i.ytimg.com/thumb.jpg",
    "https://i.ytimg.com:8443/thumb.jpg",
  ]) assert.equal(isAllowedVideoThumbnailUrl(url, "youtube"), false, url);
  assert.equal(isAllowedVideoThumbnailUrl("https://i.ytimg.com/thumb.jpg", "vimeo"), false);
});

test("unapproved video thumbnails are never fetched and oversized approved thumbnails fail at the cap", async () => {
  const { fetchCanonicalVideoPreview } = await safety();
  const lookupHost = async () => [{ address: "93.184.216.34", family: 4 }];
  let requests = 0;
  const unapproved = await fetchCanonicalVideoPreview("https://vimeo.com/76979871", {
    lookupHost,
    requestImpl: async () => {
      requests += 1;
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: Buffer.from(JSON.stringify({ title: "Video", thumbnail_url: "https://evil.example/thumb.jpg" })),
      };
    },
  });
  assert.equal(unapproved, null);
  assert.equal(requests, 1, "only the fixed oEmbed endpoint may be requested");

  await assert.rejects(fetchCanonicalVideoPreview("https://vimeo.com/76979871", {
    thumbnailMaxBytes: 4,
    lookupHost,
    requestImpl: async (url) => url.pathname === "/api/oembed.json"
      ? {
        status: 200,
        headers: { "content-type": "application/json" },
        body: Buffer.from(JSON.stringify({ title: "Video", thumbnail_url: "https://i.vimeocdn.com/video/1.jpg" })),
      }
      : { status: 200, headers: { "content-type": "image/jpeg" }, body: Buffer.from([1, 2, 3, 4, 5]) },
  }), /size limit/);
});

test("login and bot challenge pages are recognized without attempting a bypass", async () => {
  const { isLoginOrBotChallengePage } = await safety();
  assert.equal(isLoginOrBotChallengePage("<html><title>Sign in to Example</title></html>"), true);
  assert.equal(isLoginOrBotChallengePage("<html><div id=\"challenge-form\">Verify</div></html>"), true);
  assert.equal(isLoginOrBotChallengePage("<html><title>Example homepage</title></html>"), false);
});
